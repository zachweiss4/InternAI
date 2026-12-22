// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const END = Math.floor(Date.now() / 1000) + 20 * 86_400;
const data = vi.hoisted(() => ({
  subscriptions: [] as Array<Record<string, unknown>>,
  users: [] as Array<{ id: string; email: string }>,
  rows: [] as Array<Record<string, unknown>>,
}));
vi.mock('stripe', () => ({
  default: class {
    subscriptions = {
      list: async function* () {
        yield* data.subscriptions;
      },
    };
  },
}));
vi.mock('@/lib/db', () => ({
  prisma: {
    user: { findMany: async () => data.users },
    userSubscription: { findMany: async () => data.rows },
  },
}));

import { findBillingIssues } from '@/lib/billing/audit';

function subscription(id: string, email: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    status: 'active',
    customer: { id: `cus_${id}`, email },
    start_date: END - 30 * 86_400,
    created: END - 30 * 86_400,
    cancel_at: null,
    cancel_at_period_end: false,
    ended_at: null,
    livemode: true,
    metadata: {},
    items: {
      data: [
        {
          price: { id: 'price_basic' },
          current_period_start: END - 30 * 86_400,
          current_period_end: END,
        },
      ],
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_unit');
  vi.stubEnv('STRIPE_BASIC_PRICE_ID', 'price_basic');
  vi.stubEnv('STRIPE_PREMIUM_PRICE_ID', 'price_premium');
});

describe('billing check', () => {
  it('lists only the subscriptions that should not be charged again', async () => {
    data.users = ['paying', 'cancelled', 'double', 'renewing', 'none'].map((name) => ({
      id: name,
      email: `${name}@example.test`,
    }));
    const row = (userId: string, status: string, days: number) => ({
      userId,
      plan: 'basic',
      status,
      currentPeriodEnd: new Date(Date.now() + days * 86_400_000),
    });
    data.rows = [
      row('paying', 'active', 20),
      row('cancelled', 'cancelled', 20),
      row('double', 'active', 20),
      row('renewing', 'active', -1),
    ];
    data.subscriptions = [
      subscription('s1', 'paying@example.test'),
      subscription('s2', 'Cancelled@example.test'),
      subscription('s3', 'double@example.test', { created: END - 60 * 86_400 }),
      subscription('s4', 'double@example.test'),
      subscription('s5', 'renewing@example.test'),
      subscription('s6', 'stranger@example.test'),
      subscription('s7', 'none@example.test'),
      subscription('s8', 'cancelled@example.test', { cancel_at_period_end: true }),
      subscription('s9', 'cancelled@example.test', {
        items: { data: [{ price: { id: 'price_other_product' } }] },
      }),
    ];

    const { checked, issues } = await findBillingIssues();

    expect(checked).toBe(7);
    expect(Object.fromEntries(issues.map((issue) => [issue.subscriptionId, issue.reason]))).toEqual(
      {
        s2: 'cancelled_here',
        s3: 'second_subscription',
        s6: 'no_account',
        s7: 'no_access',
      },
    );
    expect(issues.find((issue) => issue.subscriptionId === 's2')?.dashboardUrl).toBe(
      'https://dashboard.stripe.com/subscriptions/s2',
    );
  });
});
