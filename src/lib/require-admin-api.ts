import 'server-only';
import { headers } from 'next/headers';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { env } from '@/lib/env';
import type { SessionUser } from '@/lib/require-auth';

/** Admin gate for API routes: the signed-in admin, or the response to send instead. */
export async function requireAdminApi(): Promise<{ user: SessionUser } | { response: Response }> {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    return { response: Response.json({ error: 'Unauthorized' }, { status: 401 }) };
  }
  const ownerEmail = env.OWNER_EMAIL?.toLowerCase();
  const isOwner = ownerEmail && session.user.email.toLowerCase() === ownerEmail;
  if (session.user.role !== 'admin' && !isOwner) {
    return { response: Response.json({ error: 'Forbidden' }, { status: 403 }) };
  }
  if (isOwner && session.user.role !== 'admin') {
    await prisma.user
      .update({ where: { id: session.user.id }, data: { role: 'admin' } })
      .catch(() => {});
  }
  return { user: session.user };
}
