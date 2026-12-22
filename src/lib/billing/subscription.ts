import 'server-only';
import type Stripe from 'stripe';
import { hasPaidAccess, isPaidPlan, type PaidPlan } from '@/lib/billing/access';
import { prisma } from '@/lib/db';
import {
  isStripeConfigured,
  planForPriceId,
  priceIdForPlan,
  readStripeSubscription,
  type StripePlanState,
  stripeClient,
} from '@/lib/stripe-billing/client';

/**
 * The one place that reads and changes a person's plan.  There is no Stripe
 * webhook, so Stripe is asked at the moments its answer matters: when a paid
 * period has passed, when a checkout was left open, and on cancel.
 */

type SubscriptionRow = NonNullable<Awaited<ReturnType<typeof prisma.userSubscription.findUnique>>>;

const HOUR_MS = 60 * 60 * 1000;

export interface CurrentSubscription {
  row: SubscriptionRow | null;
  hasAccess: boolean;
}

export class AlreadySubscribedError extends Error {}

export function subscriptionPayload({ row, hasAccess }: CurrentSubscription) {
  // A plan that has run out reads as Free, so it can be bought again.
  if (!row || !hasAccess) return { plan: 'free', status: 'none', currentPeriodEnd: null };
  return {
    plan: row.plan,
    status: row.status,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    renews: isStripeBacked(row) && row.status === 'active',
  };
}

function isStripeBacked(row: SubscriptionRow): boolean {
  return Boolean(row.stripeSubscriptionId || row.checkoutSessionId);
}

function customerIdOf(customer: string | { id: string } | null): string | null {
  return typeof customer === 'string' ? customer : (customer?.id ?? null);
}

/** The subscription a row was bought with; rows from before the ids were stored only have the checkout. */
async function stripeStateFor(
  stripe: Stripe,
  row: SubscriptionRow,
): Promise<StripePlanState | null> {
  if (row.stripeSubscriptionId) {
    return readStripeSubscription(await stripe.subscriptions.retrieve(row.stripeSubscriptionId));
  }
  if (!row.checkoutSessionId) return null;
  const session = await stripe.checkout.sessions.retrieve(row.checkoutSessionId, {
    expand: ['subscription'],
  });
  return session.subscription && typeof session.subscription !== 'string'
    ? readStripeSubscription(session.subscription)
    : null;
}

function isStripeCheckDue(row: SubscriptionRow, now: Date): boolean {
  if (!isPaidPlan(row.plan) || !isStripeBacked(row)) return false;
  if (row.status === 'active') {
    return row.currentPeriodEnd !== null && row.currentPeriodEnd <= now;
  }
  return row.status === 'past_due' && now.getTime() - row.updatedAt.getTime() > HOUR_MS;
}

/** The person's plan, checked with Stripe when the paid period has passed. */
export async function currentSubscription(
  userId: string,
  now = new Date(),
): Promise<CurrentSubscription> {
  const row = await prisma.userSubscription.findUnique({ where: { userId } });
  if (!row || !isStripeCheckDue(row, now)) return { row, hasAccess: hasPaidAccess(row, now) };

  try {
    const state = await stripeStateFor(await stripeClient(), row);
    if (!state) return { row, hasAccess: hasPaidAccess(row, now) };
    const updated = await prisma.userSubscription.update({
      where: { userId },
      data: {
        plan: state.plan ?? row.plan,
        status: state.status,
        currentPeriodEnd: state.paidThrough,
        stripeCustomerId: state.customerId,
        stripeSubscriptionId: state.subscriptionId,
      },
    });
    return { row: updated, hasAccess: hasPaidAccess(updated, now) };
  } catch (error) {
    // A paying customer is not locked out because Stripe could not be reached.
    console.error(`Could not check the Stripe subscription of user ${userId}`, error);
    return { row, hasAccess: row.status === 'active' || hasPaidAccess(row, now) };
  }
}

export type CheckoutOutcome =
  | { status: 'fulfilled'; plan: string }
  | { status: 'pending' }
  /** Not this person's checkout, expired, or its subscription has ended. */
  | { status: 'rejected' };

/** Turn a paid checkout into access.  Safe to call any number of times. */
export async function fulfilCheckout(userId: string, sessionId: string): Promise<CheckoutOutcome> {
  const row = await prisma.userSubscription.findUnique({ where: { userId } });
  if (row?.checkoutSessionId === sessionId && isPaidPlan(row.plan)) {
    return { status: 'fulfilled', plan: row.plan };
  }

  const stripe = await stripeClient();
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['subscription'] });
  if (session.metadata?.userId !== userId) return { status: 'rejected' };

  const reject = async (): Promise<CheckoutOutcome> => {
    if (row?.pendingCheckoutSessionId === sessionId) {
      await prisma.userSubscription.update({
        where: { userId },
        data: { pendingCheckoutSessionId: null },
      });
    }
    return { status: 'rejected' };
  };
  if (session.status === 'expired') return reject();
  if (session.status !== 'complete' || session.payment_status === 'unpaid') {
    return { status: 'pending' };
  }
  if (!session.subscription || typeof session.subscription === 'string') return reject();
  const state = readStripeSubscription(session.subscription);
  if (!state.live) return reject();

  const previous = row ? await stripeStateFor(stripe, row).catch(() => null) : null;
  const replaced =
    previous?.live && previous.subscriptionId !== state.subscriptionId ? previous : null;
  // An older checkout opened again does not undo a later change of plan.
  if (row && replaced && replaced.created > state.created) {
    return { status: 'fulfilled', plan: row.plan };
  }

  const requested = session.metadata?.plan;
  const plan: PaidPlan = state.plan ?? (requested === 'premium' ? 'premium' : 'basic');
  const data = {
    plan,
    status: state.status,
    currentPeriodEnd: state.paidThrough,
    checkoutSessionId: sessionId,
    stripeCustomerId: state.customerId,
    stripeSubscriptionId: state.subscriptionId,
    pendingCheckoutSessionId: null,
  };
  await prisma.userSubscription.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });

  if (replaced) {
    try {
      // Ends the old plan now and credits its unused days to the next bill.
      await stripe.subscriptions.cancel(replaced.subscriptionId, {
        prorate: true,
        invoice_now: true,
      });
    } catch (error) {
      console.error(
        `User ${userId} changed plan but the old subscription ${replaced.subscriptionId} is still live`,
        error,
      );
    }
  }
  return { status: 'fulfilled', plan };
}

/** Picks up a checkout that was paid for but whose success page never loaded. */
export async function settlePendingCheckout(userId: string): Promise<boolean> {
  if (!isStripeConfigured()) return false;
  const row = await prisma.userSubscription.findUnique({ where: { userId } });
  if (!row?.pendingCheckoutSessionId) return false;
  try {
    const outcome = await fulfilCheckout(userId, row.pendingCheckoutSessionId);
    return outcome.status === 'fulfilled';
  } catch (error) {
    console.error(`Could not check the open checkout of user ${userId}`, error);
    return false;
  }
}

export async function startCheckout(
  user: { id: string; email: string },
  plan: PaidPlan,
  appUrl: string,
): Promise<string | null> {
  const price = priceIdForPlan(plan);
  if (!price) throw new Error(`${plan} price is not configured`);

  const { row, hasAccess } = await currentSubscription(user.id);
  if (row && hasAccess && isStripeBacked(row) && row.status === 'active' && row.plan === plan) {
    throw new AlreadySubscribedError(`You already have the ${plan} plan.`);
  }

  const stripe = await stripeClient();
  // The same Stripe customer, so credit from the old plan reaches the new one.
  const state = row ? await stripeStateFor(stripe, row).catch(() => null) : null;
  const metadata = { userId: user.id, plan };
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    ...(state ? { customer: state.customerId } : { customer_email: user.email }),
    line_items: [{ price, quantity: 1 }],
    success_url: `${appUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/pricing`,
    metadata,
    subscription_data: { metadata },
    ...(state?.live
      ? {
          custom_text: {
            submit: {
              message:
                'Your current plan ends when this one starts. Its unused days are credited to your next bill.',
            },
          },
        }
      : {}),
  });
  await prisma.userSubscription.upsert({
    where: { userId: user.id },
    create: { userId: user.id, pendingCheckoutSessionId: session.id },
    update: { pendingCheckoutSessionId: session.id },
  });
  return session.url;
}

/** Every subscription Stripe can still charge this person for, including one an earlier change of plan left behind. */
async function liveSubscriptions(
  stripe: Stripe,
  user: { id: string; email: string },
  row: SubscriptionRow | null,
): Promise<StripePlanState[]> {
  const found = new Map<string, StripePlanState>();
  const own = row ? await stripeStateFor(stripe, row) : null;
  if (own?.live) found.set(own.subscriptionId, own);

  const customerIds = new Set<string>(own ? [own.customerId] : []);
  const customers = await stripe.customers.list({ email: user.email, limit: 100 });
  for (const customer of customers.data) customerIds.add(customer.id);

  for (const customer of customerIds) {
    const subscriptions = await stripe.subscriptions.list({ customer, limit: 100 });
    for (const subscription of subscriptions.data) {
      const state = readStripeSubscription(subscription);
      if (!state.live || found.has(state.subscriptionId)) continue;
      if (!planForPriceId(subscription.items.data[0]?.price?.id)) continue;
      if (await belongsToUser(stripe, subscription, user.id)) {
        found.set(state.subscriptionId, state);
      }
    }
  }
  return [...found.values()];
}

/** An email address alone is not proof: the checkout must have been started by this account. */
async function belongsToUser(
  stripe: Stripe,
  subscription: Stripe.Subscription,
  userId: string,
): Promise<boolean> {
  if (subscription.metadata?.userId) return subscription.metadata.userId === userId;
  const sessions = await stripe.checkout.sessions.list({
    subscription: subscription.id,
    limit: 1,
  });
  return sessions.data[0]?.metadata?.userId === userId;
}

/**
 * Stop future charges and keep the access already paid for.  Throws when
 * Stripe did not confirm, and then nothing is changed here either.
 */
export async function cancelSubscription(
  user: { id: string; email: string },
  now = new Date(),
): Promise<CurrentSubscription> {
  const row = await prisma.userSubscription.findUnique({ where: { userId: user.id } });
  let paidThrough = row?.currentPeriodEnd ?? null;
  let ended: StripePlanState | null = null;

  if (isStripeConfigured()) {
    const stripe = await stripeClient();
    for (const state of await liveSubscriptions(stripe, user, row)) {
      if (state.status === 'past_due') {
        // The next charge would be a retry of a failed one, so there is no paid period to finish.
        await stripe.subscriptions.cancel(state.subscriptionId);
      } else if (!state.ending) {
        await stripe.subscriptions.update(state.subscriptionId, { cancel_at_period_end: true });
      }
      ended ??= state;
      if (!paidThrough || state.paidThrough > paidThrough) paidThrough = state.paidThrough;
    }
  } else if (row && isStripeBacked(row)) {
    throw new Error('Stripe is not configured, so the subscription cannot be cancelled.');
  }

  if (!row) return { row: null, hasAccess: false };
  const updated = await prisma.userSubscription.update({
    where: { userId: user.id },
    data: {
      status: 'cancelled',
      currentPeriodEnd: paidThrough,
      ...(ended
        ? { stripeCustomerId: ended.customerId, stripeSubscriptionId: ended.subscriptionId }
        : {}),
    },
  });
  return { row: updated, hasAccess: hasPaidAccess(updated, now) };
}
