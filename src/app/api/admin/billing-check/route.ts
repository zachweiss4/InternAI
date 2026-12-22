import 'server-only';
import { findBillingIssues } from '@/lib/billing/audit';
import { requireAdminApi } from '@/lib/require-admin-api';
import { isStripeConfigured } from '@/lib/stripe-billing/client';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  const admin = await requireAdminApi();
  if ('response' in admin) return admin.response;
  if (!isStripeConfigured()) {
    return Response.json({ error: 'Stripe is not configured' }, { status: 503 });
  }
  try {
    return Response.json(await findBillingIssues());
  } catch (error) {
    console.error('Billing check failed', error);
    return Response.json({ error: 'Could not read subscriptions from Stripe' }, { status: 502 });
  }
}
