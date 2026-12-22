import 'server-only';
import { z } from 'zod';
import { AlreadySubscribedError, startCheckout } from '@/lib/billing/subscription';
import { requireAuth, type SessionUser } from '@/lib/require-auth';
import { isStripeConfigured, priceIdForPlan } from '@/lib/stripe-billing/client';

export const dynamic = 'force-dynamic';

const CheckoutRequest = z.object({
  plan: z.enum(['basic', 'premium']),
});

export async function POST(req: Request) {
  let user: SessionUser;
  try {
    user = await requireAuth(req);
  } catch (res) {
    return res as Response;
  }

  if (!isStripeConfigured()) {
    return Response.json({ error: 'Stripe is not configured' }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CheckoutRequest.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Invalid request' }, { status: 400 });
  }
  const { plan } = parsed.data;
  if (!priceIdForPlan(plan)) {
    return Response.json({ error: `${plan} price is not configured` }, { status: 503 });
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  try {
    return Response.json({ url: await startCheckout(user, plan, appUrl) });
  } catch (error) {
    if (error instanceof AlreadySubscribedError) {
      return Response.json({ error: error.message }, { status: 409 });
    }
    console.error(`Could not start a checkout for user ${user.id}`, error);
    return Response.json(
      { error: 'Checkout is not available right now. Please try again.' },
      { status: 502 },
    );
  }
}
