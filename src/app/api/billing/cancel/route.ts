import 'server-only';
import { cancelSubscription, subscriptionPayload } from '@/lib/billing/subscription';
import { requireAuth, type SessionUser } from '@/lib/require-auth';

export const dynamic = 'force-dynamic';

export async function PATCH(req: Request) {
  let user: SessionUser;
  try {
    user = await requireAuth(req);
  } catch (res) {
    return res as Response;
  }

  try {
    return Response.json(subscriptionPayload(await cancelSubscription(user)));
  } catch (error) {
    console.error(`Could not cancel the subscription of user ${user.id}`, error);
    return Response.json(
      { error: 'We could not confirm the cancellation with Stripe. Please try again.' },
      { status: 502 },
    );
  }
}
