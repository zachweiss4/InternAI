import 'server-only';
import { fulfilCheckout } from '@/lib/billing/subscription';
import { requireAuth, type SessionUser } from '@/lib/require-auth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let user: SessionUser;
  try {
    user = await requireAuth(req);
  } catch (res) {
    return res as Response;
  }

  const sessionId = new URL(req.url).searchParams.get('session_id');
  if (!sessionId) {
    return Response.json({ error: 'Missing session_id' }, { status: 400 });
  }

  try {
    const outcome = await fulfilCheckout(user.id, sessionId);
    if (outcome.status === 'rejected') {
      return Response.json({ error: 'This checkout cannot be used.' }, { status: 409 });
    }
    return Response.json(outcome);
  } catch (error) {
    console.error(`Could not confirm a checkout for user ${user.id}`, error);
    return Response.json({ error: 'Could not confirm the payment yet.' }, { status: 502 });
  }
}
