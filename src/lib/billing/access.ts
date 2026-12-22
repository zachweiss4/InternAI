/** Who has paid access, from a subscription row alone (no database, no Stripe). */

export type PaidPlan = 'basic' | 'premium';

export interface AccessRow {
  plan: string;
  status: string;
  currentPeriodEnd: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Stripe retries a failed renewal for some days; access continues meanwhile. */
const PAST_DUE_GRACE_MS = 7 * DAY_MS;

export function isPaidPlan(plan: string | null | undefined): plan is PaidPlan {
  return plan === 'basic' || plan === 'premium';
}

/**
 * Active plans run until their period ends, and a cancelled plan keeps the
 * access that was already paid for.
 */
export function hasPaidAccess(row: AccessRow | null | undefined, now = new Date()): boolean {
  if (!row || !isPaidPlan(row.plan)) return false;
  const end = row.currentPeriodEnd?.getTime();
  if (row.status === 'active') return end === undefined || now.getTime() < end;
  if (end === undefined) return false;
  if (row.status === 'cancelled') return now.getTime() < end;
  if (row.status === 'past_due') return now.getTime() < end + PAST_DUE_GRACE_MS;
  return false;
}
