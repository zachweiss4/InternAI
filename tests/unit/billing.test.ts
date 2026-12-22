// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY);
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

interface Row {
  userId: string;
  plan: string;
  status: string;
  currentPeriodEnd: Date | null;
  checkoutSessionId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  pendingCheckoutSessionId: string | null;
  updatedAt: Date;
}

const db = vi.hoisted(() => ({ rows: new Map<string, Row>() }));
vi.mock('@/lib/db', () => ({
  prisma: {
    userSubscription: {
      findUnique: async ({ where }: { where: { userId: string } }) =>
        db.rows.get(where.userId) ?? null,
      update: async ({ where, data }: { where: { userId: string }; data: Partial<Row> }) => {
        const next = { ...(db.rows.get(where.userId) as Row), ...data, updatedAt: new Date() };
        db.rows.set(where.userId, next);
        return next;
      },
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { userId: string };
        create: Partial<Row>;
        update: Partial<Row>;
      }) => {
        const current = db.rows.get(where.userId);
        const next = current ? { ...current, ...update } : { ...emptyRow(where.userId), ...create };
        db.rows.set(where.userId, next);
        return next;
      },
    },
  },
}));

/** A small in-memory Stripe: only the calls the app makes. */
const stripe = vi.hoisted(() => ({
  down: false,
  subscriptions: new Map<string, Record<string, unknown>>(),
  sessions: new Map<string, Record<string, unknown>>(),
  customers: [] as Array<{ id: string; email: string }>,
  calls: [] as string[],
  created: [] as Array<Record<string, unknown>>,
}));
vi.mock('stripe', () => {
  const answer = <T>(call: string, value: () => T): T => {
    if (stripe.down) throw new Error('Stripe could not be reached');
    stripe.calls.push(call);
    return value();
  };
  const withSubscription = (id: string) => {
    const session = stripe.sessions.get(id);
    if (!session) throw new Error('No such checkout.session');
    return { ...session, subscription: stripe.subscriptions.get(session.subscription as string) };
  };
  return {
    default: class {
      subscriptions = {
        retrieve: async (id: string) =>
          answer(`retrieve ${id}`, () => stripe.subscriptions.get(id)),
        update: async (id: string, change: Record<string, unknown>) =>
          answer(`update ${id} ${JSON.stringify(change)}`, () => {
            Object.assign(stripe.subscriptions.get(id) as object, change);
          }),
        cancel: async (id: string, options?: Record<string, unknown>) =>
          answer(`cancel ${id} ${JSON.stringify(options ?? {})}`, () => {
            Object.assign(stripe.subscriptions.get(id) as object, {
              status: 'canceled',
              ended_at: seconds(NOW),
            });
          }),
        list: async ({ customer }: { customer: string }) =>
          answer(`list ${customer}`, () => ({
            data: [...stripe.subscriptions.values()].filter(
              (subscription) =>
                subscription.customer === customer && subscription.status !== 'canceled',
            ),
          })),
      };
      customers = {
        list: async ({ email }: { email: string }) =>
          answer('customers', () => ({
            data: stripe.customers.filter((customer) => customer.email === email),
          })),
      };
      checkout = {
        sessions: {
          retrieve: async (id: string) => answer(`session ${id}`, () => withSubscription(id)),
          list: async ({ subscription }: { subscription: string }) =>
            answer(`sessions of ${subscription}`, () => ({
              data: [...stripe.sessions.values()].filter(
                (session) => session.subscription === subscription,
              ),
            })),
          create: async (params: Record<string, unknown>) =>
            answer('create session', () => {
              stripe.created.push(params);
              return { id: 'cs_new', url: 'https://checkout.stripe.test/cs_new' };
            }),
        },
      };
    },
  };
});

import { hasPaidAccess } from '@/lib/billing/access';
import {
  AlreadySubscribedError,
  cancelSubscription,
  currentSubscription,
  fulfilCheckout,
  settlePendingCheckout,
  startCheckout,
  subscriptionPayload,
} from '@/lib/billing/subscription';

function emptyRow(userId: string): Row {
  return {
    userId,
    plan: 'free',
    status: 'none',
    currentPeriodEnd: null,
    checkoutSessionId: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    pendingCheckoutSessionId: null,
    updatedAt: NOW,
  };
}

const user = { id: 'u1', email: 'student@example.test' };
const row = () => db.rows.get('u1') as Row;

function seedRow(overrides: Partial<Row>) {
  db.rows.set('u1', { ...emptyRow('u1'), ...overrides });
}

function seedSubscription(
  id: string,
  options: {
    plan?: 'basic' | 'premium';
    status?: string;
    start?: Date;
    end?: Date;
    customer?: string;
    userId?: string | null;
    created?: Date;
  } = {},
) {
  const customer = options.customer ?? 'cus_1';
  const start = options.start ?? inDays(-10);
  stripe.subscriptions.set(id, {
    id,
    customer,
    status: options.status ?? 'active',
    start_date: seconds(start),
    created: seconds(options.created ?? start),
    cancel_at: null,
    cancel_at_period_end: false,
    ended_at: options.status === 'canceled' ? seconds(options.end ?? inDays(-1)) : null,
    metadata: {},
    items: {
      data: [
        {
          price: { id: options.plan === 'premium' ? 'price_premium' : 'price_basic' },
          current_period_start: seconds(start),
          current_period_end: seconds(options.end ?? inDays(20)),
        },
      ],
    },
  });
  stripe.sessions.set(`cs_${id}`, {
    id: `cs_${id}`,
    status: 'complete',
    payment_status: 'paid',
    subscription: id,
    metadata: { userId: options.userId === undefined ? 'u1' : options.userId, plan: options.plan },
  });
  if (!stripe.customers.some((entry) => entry.id === customer)) {
    stripe.customers.push({ id: customer, email: user.email });
  }
}

beforeEach(() => {
  db.rows.clear();
  stripe.down = false;
  stripe.subscriptions.clear();
  stripe.sessions.clear();
  stripe.customers = [];
  stripe.calls = [];
  stripe.created = [];
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_unit');
  vi.stubEnv('STRIPE_BASIC_PRICE_ID', 'price_basic');
  vi.stubEnv('STRIPE_PREMIUM_PRICE_ID', 'price_premium');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('who has paid access', () => {
  const access = (plan: string, status: string, end: Date | null) =>
    hasPaidAccess({ plan, status, currentPeriodEnd: end }, NOW);

  it('lasts until the paid period ends, also after cancelling', () => {
    expect(access('basic', 'active', inDays(3))).toBe(true);
    expect(access('premium', 'cancelled', inDays(3))).toBe(true);
    expect(access('premium', 'cancelled', inDays(-1))).toBe(false);
    expect(access('premium', 'active', inDays(-1))).toBe(false);
  });

  it('is never given to free, unknown or never-paid rows', () => {
    expect(access('free', 'active', inDays(3))).toBe(false);
    expect(access('premium', 'cancelled', null)).toBe(false);
    expect(access('premium', 'none', inDays(3))).toBe(false);
    expect(hasPaidAccess(null, NOW)).toBe(false);
  });

  it('continues for a week while Stripe retries a failed payment', () => {
    expect(access('basic', 'past_due', inDays(-3))).toBe(true);
    expect(access('basic', 'past_due', inDays(-8))).toBe(false);
  });
});

describe('reading a plan', () => {
  it('does not ask Stripe during a paid period', async () => {
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(5),
      checkoutSessionId: 'cs_s1',
    });
    expect((await currentSubscription('u1')).hasAccess).toBe(true);
    expect(stripe.calls).toEqual([]);
  });

  it('follows a renewal: the saved date moves to the one Stripe has', async () => {
    seedSubscription('s1', { start: inDays(-1), end: inDays(29) });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(-1),
      checkoutSessionId: 'cs_s1',
    });
    const current = await currentSubscription('u1');
    expect(current.hasAccess).toBe(true);
    expect(seconds(row().currentPeriodEnd as Date)).toBe(seconds(inDays(29)));
    expect(row()).toMatchObject({ stripeSubscriptionId: 's1', stripeCustomerId: 'cus_1' });
    expect(subscriptionPayload(current)).toMatchObject({ plan: 'basic', renews: true });
  });

  it('ends access when the subscription ended in Stripe', async () => {
    seedSubscription('s1', { status: 'canceled', end: inDays(-1) });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(-1),
      checkoutSessionId: 'cs_s1',
    });
    const current = await currentSubscription('u1');
    expect(current.hasAccess).toBe(false);
    // Shown as Free, so the pricing page offers the plan again.
    expect(subscriptionPayload(current)).toEqual({
      plan: 'free',
      status: 'none',
      currentPeriodEnd: null,
    });
  });

  it('keeps a paying customer in when Stripe cannot be reached', async () => {
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(-1),
      checkoutSessionId: 'cs_s1',
    });
    stripe.down = true;
    expect((await currentSubscription('u1')).hasAccess).toBe(true);
    expect(row().status).toBe('active');
  });

  it('ends a promo code or a grant on its date, without asking Stripe', async () => {
    seedRow({ plan: 'premium', status: 'active', currentPeriodEnd: inDays(-1) });
    expect((await currentSubscription('u1')).hasAccess).toBe(false);
    expect(stripe.calls).toEqual([]);
  });
});

describe('cancelling', () => {
  it('stops the renewal in Stripe and keeps access until the paid period ends', async () => {
    seedSubscription('s1', { end: inDays(20) });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(18),
      checkoutSessionId: 'cs_s1',
    });
    const result = await cancelSubscription(user);
    expect(stripe.calls).toContain('update s1 {"cancel_at_period_end":true}');
    expect(result.hasAccess).toBe(true);
    expect(row().status).toBe('cancelled');
    expect(seconds(row().currentPeriodEnd as Date)).toBe(seconds(inDays(20)));
  });

  it('changes nothing here when Stripe does not confirm', async () => {
    seedSubscription('s1');
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(18),
      checkoutSessionId: 'cs_s1',
    });
    stripe.down = true;
    await expect(cancelSubscription(user)).rejects.toThrow();
    expect(row().status).toBe('active');
  });

  it('also stops a second subscription left by an earlier change of plan', async () => {
    seedSubscription('s1', { plan: 'basic', customer: 'cus_old' });
    seedSubscription('s2', { plan: 'premium', customer: 'cus_new' });
    seedRow({
      plan: 'premium',
      status: 'active',
      currentPeriodEnd: inDays(18),
      checkoutSessionId: 'cs_s2',
    });
    await cancelSubscription(user);
    expect(stripe.subscriptions.get('s1')).toMatchObject({ cancel_at_period_end: true });
    expect(stripe.subscriptions.get('s2')).toMatchObject({ cancel_at_period_end: true });
  });

  it('leaves subscriptions of other accounts and other products with the same email alone', async () => {
    seedSubscription('s1');
    seedSubscription('theirs', { customer: 'cus_2', userId: 'u2' });
    seedSubscription('other', { customer: 'cus_3' });
    const other = stripe.subscriptions.get('other') as {
      items: { data: Array<{ price: unknown }> };
    };
    other.items.data[0] = { ...other.items.data[0], price: { id: 'price_other_product' } };
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(18),
      checkoutSessionId: 'cs_s1',
    });
    await cancelSubscription(user);
    expect(stripe.subscriptions.get('theirs')).toMatchObject({ cancel_at_period_end: false });
    expect(stripe.subscriptions.get('other')).toMatchObject({ cancel_at_period_end: false });
  });

  it('ends a past-due subscription at once, so the failed charge is not retried', async () => {
    seedSubscription('s1', { status: 'past_due', start: inDays(-2) });
    seedRow({
      plan: 'basic',
      status: 'past_due',
      currentPeriodEnd: inDays(-2),
      stripeSubscriptionId: 's1',
    });
    await cancelSubscription(user);
    expect(stripe.calls).toContain('cancel s1 {}');
    expect((await currentSubscription('u1')).hasAccess).toBe(false);
  });

  it('cancels a promo plan without a Stripe subscription', async () => {
    seedRow({ plan: 'premium', status: 'active', currentPeriodEnd: inDays(90) });
    const result = await cancelSubscription(user);
    expect(result.hasAccess).toBe(true);
    expect(row().status).toBe('cancelled');
  });
});

describe('confirming a checkout', () => {
  it('gives the plan that was paid for, through the date Stripe states', async () => {
    seedSubscription('s1', { plan: 'premium', end: inDays(31) });
    expect(await fulfilCheckout('u1', 'cs_s1')).toEqual({ status: 'fulfilled', plan: 'premium' });
    expect(row()).toMatchObject({ plan: 'premium', status: 'active', stripeSubscriptionId: 's1' });
    expect(seconds(row().currentPeriodEnd as Date)).toBe(seconds(inDays(31)));
  });

  it("refuses someone else's checkout", async () => {
    seedSubscription('s1', { userId: 'u2' });
    expect((await fulfilCheckout('u1', 'cs_s1')).status).toBe('rejected');
    expect(db.rows.size).toBe(0);
  });

  it('refuses an old checkout whose subscription has ended', async () => {
    seedSubscription('s1', { status: 'canceled' });
    expect((await fulfilCheckout('u1', 'cs_s1')).status).toBe('rejected');
    expect(db.rows.size).toBe(0);
  });

  it('waits while the payment is not complete', async () => {
    seedSubscription('s1');
    Object.assign(stripe.sessions.get('cs_s1') as object, { status: 'open' });
    expect((await fulfilCheckout('u1', 'cs_s1')).status).toBe('pending');
    Object.assign(stripe.sessions.get('cs_s1') as object, {
      status: 'complete',
      payment_status: 'unpaid',
    });
    expect((await fulfilCheckout('u1', 'cs_s1')).status).toBe('pending');
  });

  it('ends the old subscription, with credit, when the plan changes', async () => {
    seedSubscription('s1', { plan: 'basic', start: inDays(-10) });
    seedSubscription('s2', { plan: 'premium', start: inDays(0) });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(20),
      checkoutSessionId: 'cs_s1',
    });
    await fulfilCheckout('u1', 'cs_s2');
    expect(stripe.calls).toContain('cancel s1 {"prorate":true,"invoice_now":true}');
    expect(row()).toMatchObject({ plan: 'premium', stripeSubscriptionId: 's2' });
  });

  it('does not go back to an older plan when its success page is opened again', async () => {
    seedSubscription('s1', { plan: 'basic', start: inDays(-10) });
    seedSubscription('s2', { plan: 'premium', start: inDays(0) });
    seedRow({
      plan: 'premium',
      status: 'active',
      currentPeriodEnd: inDays(30),
      checkoutSessionId: 'cs_s2',
    });
    await fulfilCheckout('u1', 'cs_s1');
    expect(row().plan).toBe('premium');
    expect(stripe.calls.some((call) => call.startsWith('cancel'))).toBe(false);
  });

  it('picks up a paid checkout whose success page never loaded', async () => {
    seedSubscription('s1', { plan: 'basic' });
    seedRow({ pendingCheckoutSessionId: 'cs_s1' });
    expect(await settlePendingCheckout('u1')).toBe(true);
    expect(row()).toMatchObject({
      plan: 'basic',
      status: 'active',
      pendingCheckoutSessionId: null,
    });
    stripe.calls = [];
    expect(await settlePendingCheckout('u1')).toBe(false);
    expect(stripe.calls).toEqual([]);
  });

  it('forgets a checkout that expired unpaid', async () => {
    stripe.sessions.set('cs_x', { id: 'cs_x', status: 'expired', metadata: { userId: 'u1' } });
    seedRow({ pendingCheckoutSessionId: 'cs_x' });
    expect(await settlePendingCheckout('u1')).toBe(false);
    expect(row().pendingCheckoutSessionId).toBeNull();
  });
});

describe('starting a checkout', () => {
  it('remembers the checkout and says whose it is', async () => {
    expect(await startCheckout(user, 'basic', 'https://internai.test')).toBe(
      'https://checkout.stripe.test/cs_new',
    );
    expect(row()).toMatchObject({ plan: 'free', pendingCheckoutSessionId: 'cs_new' });
    expect(stripe.created[0]).toMatchObject({
      customer_email: user.email,
      metadata: { userId: 'u1', plan: 'basic' },
      subscription_data: { metadata: { userId: 'u1', plan: 'basic' } },
    });
  });

  it('does not sell the plan the person already has', async () => {
    seedSubscription('s1', { plan: 'basic' });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(20),
      checkoutSessionId: 'cs_s1',
    });
    await expect(startCheckout(user, 'basic', 'https://internai.test')).rejects.toBeInstanceOf(
      AlreadySubscribedError,
    );
    expect(stripe.created).toEqual([]);
  });

  it('keeps the same Stripe customer for a change of plan and explains the credit', async () => {
    seedSubscription('s1', { plan: 'basic' });
    seedRow({
      plan: 'basic',
      status: 'active',
      currentPeriodEnd: inDays(20),
      checkoutSessionId: 'cs_s1',
    });
    await startCheckout(user, 'premium', 'https://internai.test');
    expect(stripe.created[0]).toMatchObject({ customer: 'cus_1' });
    expect(stripe.created[0]).not.toHaveProperty('customer_email');
    expect(JSON.stringify(stripe.created[0]?.custom_text)).toContain('credited');
  });
});
