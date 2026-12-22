import 'server-only';
import {
  alertFields,
  alertLocations,
  buildAlertSearchRequests,
  requestsForRun,
} from '@/lib/alerts/search-requests';
import { assertCronAuthorized } from '@/lib/cron';
import { prisma } from '@/lib/db';
import { sendEmail } from '@/lib/email/send';
import { jobAlertEmail } from '@/lib/email/templates';
import { env } from '@/lib/env';
import { loadCoawpListings } from '@/lib/search/coawp-listings';
import { type InternshipSearchResult, searchInternshipsDetailed } from '@/lib/search/internships';
import { canonicalPostingUrl } from '@/lib/search/posting-url';
import { loadSimplifyListings } from '@/lib/search/simplify-listings';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Newest listings read per search.  More than one email holds, so a busy day is not cut short. */
const ALERT_RESULT_LIMIT = 60;
const JOBS_PER_EMAIL = 10;
/**
 * The cron is daily but its start time moves, and a run is stamped after its
 * searches finish.  Without slack, the next day's run is seconds too early and
 * a daily alert only runs every other day.
 */
const CADENCE_SLACK_MS = 6 * 60 * 60 * 1000;
/** Sources can list a job some days after its posting date. */
const LISTING_LAG_MS = 14 * DAY_MS;
/** A cold instance has no copy of the shared lists yet; wait for them once instead of per search. */
const LIST_PRELOAD_MS = 15_000;
/** Per-search provider budget inside the cron (shorter than interactive search). */
const ALERT_SEARCH_DEADLINE_MS = 15_000;
/** Stop starting new alerts after this; unprocessed alerts are picked up next run. */
const CRON_WORK_BUDGET_MS = 42_000;
const SENT_JOB_RETENTION_DAYS = 180;
const TIMEFRAME_DAYS: Record<string, number> = {
  daily: 1,
  three_days: 3,
  weekly: 7,
};

/** Same posting key the search uses, so one job found by two providers is one notification. */
export function postingKey(job: InternshipSearchResult): string {
  const canonical = canonicalPostingUrl(job.applyUrl);
  return canonical
    ? `posting:${canonical}`
    : `posting:${job.company}|${job.title}|${job.location}`.toLowerCase();
}

function dedupeJobs(jobs: InternshipSearchResult[]): InternshipSearchResult[] {
  const seen = new Map<string, InternshipSearchResult>();
  for (const job of jobs) {
    const key = postingKey(job);
    const current = seen.get(key);
    if (!current || (job.matchScore ?? 0) > (current.matchScore ?? 0)) {
      seen.set(key, job);
    }
  }
  return [...seen.values()];
}

/** One job from each search in turn, so the first field cannot fill the whole email. */
function takeTurns<T>(lists: T[][]): T[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const merged: T[] = [];
  for (let index = 0; index < longest; index++) {
    for (const list of lists) {
      const item = list[index];
      if (item !== undefined) merged.push(item);
    }
  }
  return merged;
}

/** Posted well before the alert existed, so it is not news even if this run is the first to see it. */
function predatesAlert(job: InternshipSearchResult, alertCreatedAt: Date | null): boolean {
  if (!job.postedAt || !alertCreatedAt) return false;
  const posted = Date.parse(job.postedAt);
  return Number.isFinite(posted) && posted < alertCreatedAt.getTime() - LISTING_LAG_MS;
}

function searchUrlForAlert(alert: {
  field: string | null;
  fieldNames?: string[];
  location: string | null;
  locations?: string[];
  season?: string | null;
  companyNames: string[];
}): string {
  const fields = alertFields(alert);
  const locations = alertLocations(alert);
  // All fields, so the link reproduces a combined alert ("Product Management or Data Science").
  const params = new URLSearchParams({
    q: `${fields.length > 0 ? fields.join(' or ') : 'internship'} internship`.replace(
      /\binternship internship\b/i,
      'internship',
    ),
    sort: 'newest',
  });
  if (locations[0]) params.set('location', locations[0]);
  if (alert.season === 'summer' || alert.season === 'fall') params.set('season', alert.season);
  const onlyCompany = alert.companyNames.length === 1 ? alert.companyNames[0] : null;
  if (onlyCompany) params.set('company', onlyCompany);
  return `${env.NEXT_PUBLIC_APP_URL}/search?${params.toString()}`;
}

async function fetchAlertJobs(
  alert: {
    field: string | null;
    fieldNames: string[];
    location: string | null;
    locations: string[];
    season: string | null;
    companyNames: string[];
  },
  runNumber: number,
): Promise<{ jobs: InternshipSearchResult[]; unavailable: boolean; partial: boolean }> {
  const requests = requestsForRun(buildAlertSearchRequests(alert, ALERT_RESULT_LIMIT), runNumber);
  const searches = requests.map((request) =>
    searchInternshipsDetailed(request, { deadlineMs: ALERT_SEARCH_DEADLINE_MS }),
  );

  const settled = await Promise.allSettled(searches);
  const responses = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  const failedSearch = (outcome: string) => outcome === 'all_failed' || outcome === 'timeout';
  // A provider outage is not "no new internships": if no search could run,
  // the alert is retried next run instead of being marked as checked.
  const unavailable =
    settled.length > 0 &&
    (responses.length === 0 ||
      responses.every(
        (response) => response.results.length === 0 && failedSearch(response.diagnostics.outcome),
      ));
  const partial = responses.some(
    (response) =>
      response.diagnostics.outcome === 'partial' || failedSearch(response.diagnostics.outcome),
  );

  return {
    jobs: dedupeJobs(takeTurns(responses.map((response) => response.results))),
    unavailable,
    partial,
  };
}

/** Record both the result id and the cross-source posting key as seen. */
function seenJobRows(alertId: string, jobs: InternshipSearchResult[]) {
  return jobs.flatMap((job) => [
    { alertId, jobId: job.id },
    { alertId, jobId: postingKey(job) },
  ]);
}

export async function GET(req: Request) {
  const unauthorized = assertCronAuthorized(req);
  if (unauthorized) return unauthorized;

  // ?dryRun=1 runs every alert search but sends no email and writes nothing.
  const dryRun = ['1', 'true'].includes(new URL(req.url).searchParams.get('dryRun') ?? '');
  const started = Date.now();
  const dryRunReport: Array<{
    alertId: string;
    outcome: 'unavailable' | 'no_jobs' | 'initialize' | 'no_new_jobs' | 'would_send';
    partial: boolean;
    jobs: number;
    newJobs: number;
    newJobTitles: string[];
  }> = [];

  // Longest wait first: if this run is out of time, the alerts it left go first tomorrow.
  const allAlerts = (await prisma.jobAlert.findMany()).sort(
    (a, b) => (a.lastCheckedAt?.getTime() ?? 0) - (b.lastCheckedAt?.getTime() ?? 0),
  );
  if (allAlerts.length === 0) {
    return Response.json({ sent: 0, checked: 0 });
  }

  const userIds = [...new Set(allAlerts.map((alert) => alert.userId))];
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, email: true, name: true },
  });
  const userMap = new Map(users.map((user) => [user.id, user]));

  if (!dryRun) {
    await prisma.jobAlertSentJob.deleteMany({
      where: {
        sentAt: { lt: new Date(Date.now() - SENT_JOB_RETENTION_DAYS * DAY_MS) },
      },
    });
  }

  let sent = 0;
  let initialized = 0;
  let checked = 0;
  let skipped = 0;
  let errors = 0;
  let deferred = 0;
  let unavailable = 0;
  let listsLoaded = false;
  for (const alert of allAlerts) {
    if (Date.now() - started > CRON_WORK_BUDGET_MS) {
      // Out of time for this invocation; lastCheckedAt is untouched so these run next time.
      deferred++;
      continue;
    }
    try {
      const timeframeDays = TIMEFRAME_DAYS[alert.timeframe] ?? 1;
      if (
        alert.lastCheckedAt &&
        Date.now() - alert.lastCheckedAt.getTime() < timeframeDays * DAY_MS - CADENCE_SLACK_MS
      ) {
        skipped++;
        continue;
      }
      checked++;

      const user = userMap.get(alert.userId);
      if (!user?.email) {
        if (!dryRun) {
          await prisma.jobAlert.update({
            where: { id: alert.id },
            data: { lastCheckedAt: new Date() },
          });
        }
        continue;
      }

      if (!listsLoaded) {
        listsLoaded = true;
        await Promise.all([
          loadSimplifyListings(LIST_PRELOAD_MS),
          loadCoawpListings(LIST_PRELOAD_MS),
        ]);
      }
      const {
        jobs,
        unavailable: searchUnavailable,
        partial,
      } = await fetchAlertJobs(alert, Math.floor(started / DAY_MS / timeframeDays));
      if (searchUnavailable) {
        unavailable++;
        if (dryRun) {
          dryRunReport.push({
            alertId: alert.id,
            outcome: 'unavailable',
            partial,
            jobs: 0,
            newJobs: 0,
            newJobTitles: [],
          });
        }
        continue;
      }
      if (jobs.length === 0) {
        if (dryRun) {
          dryRunReport.push({
            alertId: alert.id,
            outcome: 'no_jobs',
            partial,
            jobs: 0,
            newJobs: 0,
            newJobTitles: [],
          });
          continue;
        }
        await prisma.jobAlert.update({
          where: { id: alert.id },
          data: { lastCheckedAt: new Date() },
        });
        continue;
      }

      const [alreadySent, applications] = await Promise.all([
        prisma.jobAlertSentJob.findMany({
          where: { alertId: alert.id },
          select: { jobId: true },
        }),
        prisma.jobApplication.findMany({
          where: { userId: alert.userId },
          select: { jobId: true, applyUrl: true },
        }),
      ]);
      const known = new Set(alreadySent.map((job) => job.jobId));
      for (const application of applications) {
        known.add(application.jobId);
        const canonical = canonicalPostingUrl(application.applyUrl);
        if (canonical) known.add(`posting:${canonical}`);
      }
      const newJobs = jobs.filter(
        (job) =>
          !known.has(job.id) && !known.has(postingKey(job)) && !predatesAlert(job, alert.createdAt),
      );
      const emailedJobs = newJobs.slice(0, JOBS_PER_EMAIL);

      if (dryRun) {
        dryRunReport.push({
          alertId: alert.id,
          outcome: !alert.lastCheckedAt
            ? 'initialize'
            : newJobs.length === 0
              ? 'no_new_jobs'
              : 'would_send',
          partial,
          jobs: jobs.length,
          newJobs: newJobs.length,
          newJobTitles: emailedJobs.map((job) => `${job.title} — ${job.company}`),
        });
        continue;
      }

      if (!alert.lastCheckedAt) {
        await prisma.jobAlertSentJob.createMany({
          data: seenJobRows(alert.id, jobs),
          skipDuplicates: true,
        });
        await prisma.jobAlert.update({
          where: { id: alert.id },
          data: { lastCheckedAt: new Date() },
        });
        initialized++;
        continue;
      }

      if (newJobs.length === 0) {
        await prisma.jobAlert.update({
          where: { id: alert.id },
          data: { lastCheckedAt: new Date() },
        });
        continue;
      }

      const searchUrl = searchUrlForAlert(alert);
      await sendEmail({
        to: user.email,
        ...jobAlertEmail({
          name: user.name ?? 'there',
          field: alert.field,
          fieldNames: alertFields(alert),
          companyNames: alert.companyNames,
          location: alert.location,
          locations: alertLocations(alert),
          season: alert.season,
          jobs: emailedJobs,
          moreJobs: newJobs.length - emailedJobs.length,
          searchUrl,
        }),
      });

      await prisma.jobAlertSentJob.createMany({
        // Only what the email listed; the rest is still new next time.
        data: seenJobRows(alert.id, emailedJobs),
        skipDuplicates: true,
      });

      await prisma.jobAlert.update({
        where: { id: alert.id },
        data: { lastCheckedAt: new Date(), lastNotifiedAt: new Date() },
      });
      sent++;
    } catch (error) {
      console.error(`Job alert ${alert.id} failed`, error);
      errors++;
    }
  }

  return Response.json({
    sent,
    checked,
    total: allAlerts.length,
    skipped,
    initialized,
    errors,
    deferred,
    unavailable,
    ...(dryRun ? { dryRun: true, alerts: dryRunReport } : {}),
  });
}
