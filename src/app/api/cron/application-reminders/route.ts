import 'server-only';
import { assertCronAuthorized } from '@/lib/cron';
import { prisma } from '@/lib/db';
import { sendEmail } from '@/lib/email/send';
import { applicationReminderEmail } from '@/lib/email/templates';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const QUIET_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;
const APPLICATIONS_PER_EMAIL = 15;
/** Stop starting new emails after this; people not reached are picked up by the next run. */
const CRON_WORK_BUDGET_MS = 45_000;

export async function GET(req: Request) {
  const unauthorized = assertCronAuthorized(req);
  if (unauthorized) return unauthorized;

  const started = Date.now();
  const quiet = await prisma.jobApplication.findMany({
    where: {
      status: 'Applied',
      updatedAt: { lt: new Date(started - QUIET_PERIOD_MS) },
      reminderSentAt: null,
    },
    orderBy: { appliedAt: 'asc' },
  });
  if (quiet.length === 0) {
    return Response.json({ sent: 0, failed: 0, deferred: 0, checked: 0 });
  }

  const byUser = new Map<string, typeof quiet>();
  for (const application of quiet) {
    const list = byUser.get(application.userId);
    if (list) list.push(application);
    else byUser.set(application.userId, [application]);
  }
  const users = await prisma.user.findMany({
    where: { id: { in: [...byUser.keys()] } },
    select: { id: true, email: true, name: true },
  });

  let sent = 0;
  let failed = 0;
  let deferred = 0;
  for (const user of users) {
    const applications = (byUser.get(user.id) ?? []).slice(0, APPLICATIONS_PER_EMAIL);
    if (!user.email || applications.length === 0) continue;
    if (Date.now() - started > CRON_WORK_BUDGET_MS) {
      deferred++;
      continue;
    }
    try {
      await sendEmail({
        to: user.email,
        ...applicationReminderEmail({
          name: user.name || 'there',
          applications,
          applicationsUrl: `${env.NEXT_PUBLIC_APP_URL}/applications`,
        }),
      });
      await prisma.jobApplication.updateMany({
        where: { id: { in: applications.map((application) => application.id) } },
        data: { reminderSentAt: new Date() },
      });
      sent++;
    } catch (error) {
      console.error(`Application reminder failed for user ${user.id}`, error);
      failed++;
    }
  }

  return Response.json({ sent, failed, deferred, checked: quiet.length });
}
