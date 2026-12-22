import 'server-only';
import {
  currentSubscription,
  settlePendingCheckout,
  subscriptionPayload,
} from '@/lib/billing/subscription';
import { requireAuth, type SessionUser } from '@/lib/require-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let user: SessionUser;
  try {
    user = await requireAuth(req);
  } catch (res) {
    return res as Response;
  }

  await settlePendingCheckout(user.id);
  return Response.json(subscriptionPayload(await currentSubscription(user.id)));
}
