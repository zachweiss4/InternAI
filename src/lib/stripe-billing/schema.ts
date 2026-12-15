// Shared schemas for Stripe billing results. Safe to import from client components.

import { z } from 'zod';

export const verifiedPaymentSchema = z.object({
  amount_usd: z.number(),
  customer_email: z.string().email().nullable().optional(),
  plan: z.enum(['basic', 'premium']).nullable().optional(),
  product_name: z.string().nullable().optional(),
  paid_at: z.string().nullable().optional(),
});

export const checkoutVerificationResultSchema = z.object({
  verified: z.boolean(),
  payment: verifiedPaymentSchema.optional(),
  error: z.string().optional(),
});

export type CheckoutVerificationResult = z.infer<typeof checkoutVerificationResultSchema>;
