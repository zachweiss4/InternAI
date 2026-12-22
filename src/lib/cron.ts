import 'server-only';

export function assertCronAuthorized(req: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Anyone could start these jobs, so a deployment without the secret refuses them.
    if (!process.env.VERCEL) return null;
    console.error('CRON_SECRET is not set, so scheduled jobs are refused.');
    return Response.json({ error: 'Not configured' }, { status: 503 });
  }

  const auth = req.headers.get('authorization');
  if (auth !== `Bearer ${secret}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}
