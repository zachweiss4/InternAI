import 'server-only';
import { hasPaidAccess } from '@/lib/billing/access';
import { prisma } from '@/lib/db';
import { planForPriceId, readStripeSubscription, stripeClient } from '@/lib/stripe-billing/client';

export interface BillingIssue {
  email: string;
  /** Why this subscription should not be charged, or needs a look. */
  reason: 'no_account' | 'no_access' | 'cancelled_here' | 'second_subscription';
  plan: string;
  subscriptionId: string;
  nextCharge: string;
  dashboardUrl: string;
}

const MAX_SUBSCRIPTIONS = 1000;

/**
 * Subscriptions Stripe will charge again although the person has no matching
 * plan here.  Until December 22, 2026 cancelling in the app did not reach
 * Stripe, and changing plan started a second subscription.  Read-only.
 */
export async function findBillingIssues(now = new Date()): Promise<{
  checked: number;
  issues: BillingIssue[];
}> {
  const stripe = await stripeClient();
  const charged: Array<{
    state: ReturnType<typeof readStripeSubscription>;
    email: string;
    userId: string | null;
    livemode: boolean;
  }> = [];
  for await (const subscription of stripe.subscriptions.list({
    status: 'active',
    limit: 100,
    expand: ['data.customer'],
  })) {
    if (charged.length >= MAX_SUBSCRIPTIONS) break;
    if (!planForPriceId(subscription.items.data[0]?.price?.id)) continue;
    const state = readStripeSubscription(subscription);
    if (state.ending) continue;
    const customer = subscription.customer;
    charged.push({
      state,
      email:
        typeof customer !== 'string' && !customer.deleted
          ? (customer.email ?? '').toLowerCase()
          : '',
      userId: subscription.metadata?.userId ?? null,
      livemode: subscription.livemode,
    });
  }

  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: charged.map((entry) => entry.email).filter(Boolean) } },
        { id: { in: charged.flatMap((entry) => (entry.userId ? [entry.userId] : [])) } },
      ],
    },
    select: { id: true, email: true },
  });
  const byId = new Map(users.map((user) => [user.id, user]));
  const byEmail = new Map(users.map((user) => [user.email.toLowerCase(), user]));
  const rows = await prisma.userSubscription.findMany({
    where: { userId: { in: users.map((user) => user.id) } },
  });
  const rowByUser = new Map(rows.map((row) => [row.userId, row]));

  // Newest first: the newest subscription is the plan the person chose last.
  const seen = new Set<string>();
  const issues: BillingIssue[] = [];
  for (const entry of charged.sort((a, b) => b.state.created - a.state.created)) {
    const user = (entry.userId && byId.get(entry.userId)) || byEmail.get(entry.email);
    const row = user ? rowByUser.get(user.id) : undefined;
    const reason: BillingIssue['reason'] | null = !user
      ? 'no_account'
      : seen.has(user.id)
        ? 'second_subscription'
        : row?.status === 'cancelled'
          ? 'cancelled_here'
          : // A renewal the app has not looked up yet is not a problem.
            !row || (row.status !== 'active' && !hasPaidAccess(row, now))
            ? 'no_access'
            : null;
    if (user) seen.add(user.id);
    if (!reason) continue;
    issues.push({
      email: user?.email ?? entry.email,
      reason,
      plan: entry.state.plan ?? 'unknown',
      subscriptionId: entry.state.subscriptionId,
      nextCharge: entry.state.paidThrough.toISOString(),
      dashboardUrl: `https://dashboard.stripe.com/${entry.livemode ? '' : 'test/'}subscriptions/${entry.state.subscriptionId}`,
    });
  }
  return { checked: charged.length, issues };
}
