import { z } from 'zod';

export const SubscriptionStatusSchema = z.object({
  plan: z.enum(['free', 'basic', 'premium']),
  status: z.enum(['active', 'cancelled', 'past_due', 'none']),
  currentPeriodEnd: z.string().nullable(),
  /** False for a plan that ends on its own: a promo code, a grant or a cancelled plan. */
  renews: z.boolean().optional(),
});

export const PollResponseSchema = z.object({
  status: z.enum(['pending', 'fulfilled']),
  plan: z.enum(['free', 'basic', 'premium']).optional(),
});

export type SubscriptionStatus = z.infer<typeof SubscriptionStatusSchema>;
export type PollResponse = z.infer<typeof PollResponseSchema>;
