// Server-only helpers for Stripe billing.

import 'server-only';
import type Stripe from 'stripe';
import type { PaidPlan } from '@/lib/billing/access';

export class StripeBillingConfigurationError extends Error {
  constructor(message = 'Stripe billing is not configured. Set STRIPE_SECRET_KEY.') {
    super(message);
    this.name = 'StripeBillingConfigurationError';
  }
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

export async function stripeClient(): Promise<Stripe> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new StripeBillingConfigurationError();
  const { default: StripeSdk } = await import('stripe');
  // Some calls are made while a page or a search waits.
  return new StripeSdk(key, { timeout: 8_000, maxNetworkRetries: 1 });
}

export function priceIdForPlan(plan: PaidPlan): string | undefined {
  return plan === 'basic' ? process.env.STRIPE_BASIC_PRICE_ID : process.env.STRIPE_PREMIUM_PRICE_ID;
}

export function planForPriceId(priceId: string | undefined): PaidPlan | null {
  if (!priceId) return null;
  if (priceId === process.env.STRIPE_PREMIUM_PRICE_ID) return 'premium';
  if (priceId === process.env.STRIPE_BASIC_PRICE_ID) return 'basic';
  return null;
}

/** What a Stripe subscription means for access here. */
export interface StripePlanState {
  subscriptionId: string;
  customerId: string;
  /** Null when the price is not one of the two current plans (an older price, for example). */
  plan: PaidPlan | null;
  status: 'active' | 'cancelled' | 'past_due';
  /** Stripe can still charge for it. */
  live: boolean;
  /** It is set to end at the close of the paid period. */
  ending: boolean;
  paidThrough: Date;
  created: number;
}

export function readStripeSubscription(subscription: Stripe.Subscription): StripePlanState {
  const item = subscription.items.data[0];
  const periodStart = item?.current_period_start ?? subscription.start_date;
  const periodEnd = item?.current_period_end ?? periodStart;
  const base = {
    subscriptionId: subscription.id,
    customerId:
      typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
    plan: planForPriceId(item?.price?.id),
    created: subscription.created,
  };
  const at = (seconds: number) => new Date(seconds * 1000);

  switch (subscription.status) {
    case 'active':
    case 'trialing': {
      const ending = subscription.cancel_at_period_end || subscription.cancel_at !== null;
      return {
        ...base,
        status: ending ? 'cancelled' : 'active',
        live: true,
        ending,
        paidThrough: at(Math.min(periodEnd, subscription.cancel_at ?? periodEnd)),
      };
    }
    case 'past_due':
      // The new period has started but is not paid for.
      return {
        ...base,
        status: 'past_due',
        live: true,
        ending: subscription.cancel_at_period_end,
        paidThrough: at(periodStart),
      };
    default:
      return {
        ...base,
        status: 'cancelled',
        live: false,
        ending: true,
        paidThrough: at(Math.min(periodEnd, subscription.ended_at ?? periodStart)),
      };
  }
}
