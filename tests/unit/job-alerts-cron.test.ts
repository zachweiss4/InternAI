// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const db = vi.hoisted(() => ({
  alerts: [] as Array<Record<string, unknown>>,
  sent: [] as Array<{ alertId: string; jobId: string }>,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>,
}));
const searchMock = vi.hoisted(() => vi.fn());
const sendEmailMock = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

vi.mock('@/lib/alerts/ensure-schema', () => ({ ensureJobAlertSchema: async () => {} }));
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

const run = (query = '') => GET(new Request(`http://localhost/api/cron/job-alerts${query}`));

beforeEach(() => {
  db.alerts = [];
  db.sent = [];
  db.updates = [];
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
    expect(body.alerts).toEqual([
      expect.objectContaining({ alertId: 'alert-1', outcome: 'would_send', partial: true }),
      expect.objectContaining({ alertId: 'alert-2', outcome: 'initialize' }),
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
});
