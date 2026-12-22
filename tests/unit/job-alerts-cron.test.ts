// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const db = vi.hoisted(() => ({
  alerts: [] as Array<Record<string, unknown>>,
  sent: [] as Array<{ alertId: string; jobId: string }>,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
  applications: [] as Array<{ userId: string; jobId: string; applyUrl: string }>,
}));
const searchMock = vi.hoisted(() => vi.fn());
const sendEmailMock = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

vi.mock('@/lib/email/send', () => ({ sendEmail: sendEmailMock }));
vi.mock('@/lib/db', () => ({
  prisma: {
    jobAlert: {
      findMany: async () => db.alerts,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        db.updates.push({ id: where.id, data });
        return {};
      },
    },
    user: {
      findMany: async () => [{ id: 'user-1', email: 'student@example.test', name: 'Test' }],
    },
    jobApplication: {
      findMany: async ({ where }: { where: { userId: string } }) =>
        db.applications.filter((row) => row.userId === where.userId),
    },
    jobAlertSentJob: {
      deleteMany: async () => ({ count: 0 }),
      findMany: async ({ where }: { where: { alertId: string } }) =>
        db.sent.filter((row) => row.alertId === where.alertId).map(({ jobId }) => ({ jobId })),
      createMany: async ({ data }: { data: Array<{ alertId: string; jobId: string }> }) => {
        db.sent.push(...data);
        return { count: data.length };
      },
    },
  },
}));
const loadSimplify = vi.hoisted(() => vi.fn(async () => ({ state: 'failed' })));
vi.mock('@/lib/search/simplify-listings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/search/simplify-listings')>()),
  loadSimplifyListings: loadSimplify,
}));
vi.mock('@/lib/search/coawp-listings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/search/coawp-listings')>()),
  loadCoawpListings: async () => ({ state: 'failed' }),
}));
vi.mock('@/lib/search/internships', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/search/internships')>();
  return { ...actual, searchInternshipsDetailed: searchMock };
});

import { GET, postingKey } from '@/app/api/cron/job-alerts/route';
import type { InternshipSearchResult } from '@/lib/search/internships';

function job(overrides: Partial<InternshipSearchResult>): InternshipSearchResult {
  return {
    id: 'greenhouse-1',
    title: 'Data Science Intern',
    company: 'Acme',
    location: 'New York, NY',
    applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    source: 'Greenhouse',
    matchScore: 80,
    ...overrides,
  } as InternshipSearchResult;
}

function response(results: InternshipSearchResult[], outcome = 'results') {
  return {
    results,
    diagnostics: {
      outcome,
      durationMs: 10,
      sources: [],
      failedSources: [],
      unconfiguredSources: [],
    },
    interpretation: {},
  };
}

const DAY = 24 * 60 * 60 * 1000;

function alert(overrides: Record<string, unknown> = {}) {
  return {
    id: 'alert-1',
    userId: 'user-1',
    field: 'Data Science',
    fieldNames: ['Data Science', 'Product Management'],
    location: null,
    locations: [],
    season: null,
    companyNames: [],
    timeframe: 'daily',
    lastCheckedAt: new Date(Date.now() - 2 * DAY),
    lastNotifiedAt: null,
    ...overrides,
  };
}

/** Listings numbered so that a higher number is newer, newest first, like the real search. */
function listings(prefix: string, from: number, to: number): InternshipSearchResult[] {
  const jobs: InternshipSearchResult[] = [];
  for (let n = to; n >= from; n--) {
    jobs.push(
      job({
        id: `${prefix}-${n}`,
        title: `${prefix} Intern ${n}`,
        applyUrl: `https://boards.greenhouse.io/${prefix.toLowerCase()}/jobs/${n}`,
      }),
    );
  }
  return jobs;
}

/** Titles listed in each email that was sent, in order. */
function emailedTitles(): string[][] {
  return sendEmailMock.mock.calls.map((call) =>
    [...String((call as unknown as [{ text: string }])[0].text).matchAll(/^- (.+?) at /gm)].map(
      (match) => match[1] as string,
    ),
  );
}

const run = (query = '') => GET(new Request(`http://localhost/api/cron/job-alerts${query}`));

beforeEach(() => {
  db.alerts = [];
  db.sent = [];
  db.updates = [];
  db.applications = [];
  searchMock.mockReset();
  sendEmailMock.mockClear();
  delete process.env.CRON_SECRET;
});

describe('job alert cron', () => {
  it('treats a full provider outage as unavailable, not as "no new jobs"', async () => {
    db.alerts = [alert()];
    searchMock.mockResolvedValue(response([], 'all_failed'));

    const body = await (await run()).json();

    expect(body.unavailable).toBe(1);
    expect(sendEmailMock).not.toHaveBeenCalled();
    // lastCheckedAt untouched, so the alert is retried on the next run.
    expect(db.updates).toEqual([]);
  });

  it('notifies once for a posting returned by two providers and both fields', async () => {
    db.alerts = [alert()];
    const greenhouse = job({});
    const aggregatorCopy = job({
      id: 'jsearch-xyz',
      source: 'JSearch',
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/1?utm_source=jsearch',
      matchScore: 60,
    });
    searchMock
      .mockResolvedValueOnce(response([greenhouse]))
      .mockResolvedValueOnce(response([aggregatorCopy]));

    const body = await (await run()).json();

    expect(body.sent).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const sentIds = db.sent.map((row) => row.jobId);
    expect(sentIds).toContain('greenhouse-1');
    expect(sentIds).toContain(postingKey(greenhouse));
    expect(postingKey(aggregatorCopy)).toBe(postingKey(greenhouse));

    // Next run: the same posting under another provider id is not new.
    db.alerts = [alert({ lastCheckedAt: new Date(Date.now() - 2 * DAY) })];
    searchMock.mockReset();
    searchMock.mockResolvedValue(response([aggregatorCopy]));
    sendEmailMock.mockClear();
    const second = await (await run()).json();
    expect(second.sent).toBe(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('dry run reports what would be sent without email or database writes', async () => {
    db.alerts = [alert(), alert({ id: 'alert-2', lastCheckedAt: null })];
    searchMock.mockResolvedValue(response([job({})], 'partial'));

    const body = await (await run('?dryRun=1')).json();

    expect(body.dryRun).toBe(true);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(db.updates).toEqual([]);
    expect(db.sent).toEqual([]);
    // The alert that has never been checked goes first.
    expect(body.alerts).toEqual([
      expect.objectContaining({ alertId: 'alert-2', outcome: 'initialize' }),
      expect.objectContaining({ alertId: 'alert-1', outcome: 'would_send', partial: true }),
    ]);
  });

  it('still sends results from sources that worked when others failed', async () => {
    db.alerts = [alert({ fieldNames: ['Data Science'] })];
    searchMock.mockResolvedValue(response([job({})], 'partial'));

    const body = await (await run()).json();

    expect(body.sent).toBe(1);
    expect(body.unavailable).toBe(0);
  });

  it('requires the cron secret when one is configured', async () => {
    process.env.CRON_SECRET = 'test-secret';
    const res = await run('?dryRun=1');
    expect(res.status).toBe(401);
    expect(searchMock).not.toHaveBeenCalled();
  });

  it('checks a daily alert every day even though each run finishes after it started', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const current = alert({ fieldNames: ['Data'], field: null, lastCheckedAt: null });
      db.alerts = [current];
      const ranOn: number[] = [];
      for (let day = 1; day <= 7; day++) {
        db.updates = [];
        vi.setSystemTime(Date.UTC(2026, 11, day, 8, 0, 0));
        searchMock.mockImplementation(async () => {
          vi.setSystemTime(Date.UTC(2026, 11, day, 8, 0, 12));
          return response(listings('Data', 1, day));
        });
        await run();
        const checked = db.updates.find((update) => update.data.lastCheckedAt);
        if (checked) {
          ranOn.push(day);
          current.lastCheckedAt = checked.data.lastCheckedAt as Date;
        }
      }
      expect(ranOn).toEqual([1, 2, 3, 4, 5, 6, 7]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a weekly alert weekly', async () => {
    db.alerts = [alert({ timeframe: 'weekly', lastCheckedAt: new Date(Date.now() - 6 * DAY) })];
    expect((await (await run()).json()).skipped).toBe(1);
    db.alerts = [alert({ timeframe: 'weekly', lastCheckedAt: new Date(Date.now() - 7 * DAY) })];
    searchMock.mockResolvedValue(response([]));
    expect((await (await run()).json()).checked).toBe(1);
  });

  it('records only the jobs it emailed, says how many are left and sends those next', async () => {
    db.alerts = [alert({ fieldNames: ['Data'], field: null })];
    searchMock.mockResolvedValue(response(listings('Data', 1, 14)));

    await run();
    expect(emailedTitles()[0]).toHaveLength(10);
    expect((sendEmailMock.mock.calls as unknown as Array<[{ text: string }]>)[0]?.[0].text).toMatch(
      /4 more/,
    );
    expect(db.sent.map((row) => row.jobId)).not.toContain('Data-1');

    await run();
    expect(emailedTitles()[1]).toEqual([
      'Data Intern 4',
      'Data Intern 3',
      'Data Intern 2',
      'Data Intern 1',
    ]);
  });

  it('gives every field of an alert a share of the email', async () => {
    db.alerts = [alert({ fieldNames: ['Product', 'Data', 'Business'], field: null })];
    searchMock.mockImplementation(async ({ query }: { query: string }) =>
      response(listings(query, 1, 12)),
    );

    await run();

    const prefixes = emailedTitles()[0]?.map((title) => title.split(' ')[0]);
    expect(prefixes?.slice(0, 6)).toEqual([
      'Product',
      'Data',
      'Business',
      'Product',
      'Data',
      'Business',
    ]);
  });

  it('leaves out jobs the person already marked as applied, by id or by posting link', async () => {
    db.alerts = [alert({ fieldNames: ['Data'], field: null })];
    db.applications = [
      { userId: 'user-1', jobId: 'Data-1', applyUrl: 'https://example.test/other' },
      {
        userId: 'user-1',
        jobId: 'simplify-abc',
        applyUrl: 'https://boards.greenhouse.io/data/jobs/2?utm_source=x',
      },
    ];
    searchMock.mockResolvedValue(response(listings('Data', 1, 3)));

    await run();

    expect(emailedTitles()).toEqual([['Data Intern 3']]);
  });

  it('checks the alerts that have waited longest first', async () => {
    const newer = alert({ id: 'newer', lastCheckedAt: new Date(Date.now() - 2 * DAY) });
    const older = alert({ id: 'older', lastCheckedAt: new Date(Date.now() - 5 * DAY) });
    const never = alert({ id: 'never', lastCheckedAt: null });
    db.alerts = [newer, older, never];
    searchMock.mockResolvedValue(response([job({})]));

    await run();

    expect(db.updates.map((update) => update.id)).toEqual(['never', 'older', 'newer']);
  });

  it('waits for the large shared lists before the first search', async () => {
    db.alerts = [alert()];
    const order: string[] = [];
    loadSimplify.mockImplementationOnce(async () => {
      order.push('list');
      return { state: 'failed' };
    });
    searchMock.mockImplementation(async () => {
      order.push('search');
      return response([]);
    });
    await run();
    expect(order[0]).toBe('list');
  });

  it('does not announce listings that were posted well before the alert was made', async () => {
    db.alerts = [
      alert({
        fieldNames: ['Data'],
        field: null,
        createdAt: new Date('2026-12-01T00:00:00Z'),
      }),
    ];
    const [recent, old, undated] = listings('Data', 1, 3) as [
      InternshipSearchResult,
      InternshipSearchResult,
      InternshipSearchResult,
    ];
    recent.postedAt = '2026-12-10';
    old.postedAt = '2026-10-01';
    undated.postedAt = null;
    searchMock.mockResolvedValue(response([recent, old, undated]));

    await run();

    expect(emailedTitles()).toEqual([[recent.title, undated.title]]);
  });

  it('does not record jobs as sent when the email fails', async () => {
    db.alerts = [alert()];
    searchMock.mockResolvedValue(response([job({})]));
    sendEmailMock.mockRejectedValueOnce(new Error('resend send failed: 500'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const body = await (await run()).json();

    expect(body.errors).toBe(1);
    expect(db.sent).toEqual([]);
    expect(db.updates).toEqual([]);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
