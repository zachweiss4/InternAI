// @vitest-environment node
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
// Workday uses node:https directly; make it fail fast instead of touching the network.
vi.mock('node:https', () => ({
  request: () => {
    const handlers: Record<string, (error: Error) => void> = {};
    const req = {
      on: (event: string, handler: (error: Error) => void) => {
        handlers[event] = handler;
        return req;
      },
      write: () => undefined,
      end: () => setTimeout(() => handlers.error?.(new Error('network disabled in tests')), 0),
      destroy: () => undefined,
    };
    return req;
  },
}));

import {
  createSearchRun,
  providerSecret,
  recordFailure,
  redactProviderMessage,
  runSource,
  summarizeDiagnostics,
  trackedFetchText,
  withSearchRun,
} from '@/lib/search/source-runtime';

let server: Server;
let baseUrl = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/stall-body') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>'); // headers + first bytes, then never finish
      return;
    }
    if (req.url === '/forbidden') {
      res.writeHead(403).end('no');
      return;
    }
    if (req.url === '/invalid-key') {
      res.writeHead(401, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          error:
            'Invalid API key abcdef0123456789abcdef0123456789. See https://x.test/k?api_key=s3cret',
        }),
      );
      return;
    }
    if (req.url === '/quota') {
      res.writeHead(429).end('slow down');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end('<html>ok</html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('source runtime', () => {
  it('times out a response whose body stalls after the headers', async () => {
    const started = Date.now();
    const result = await runSource('Stall', async () => {
      const response = await trackedFetchText(`${baseUrl}/stall-body`, {}, { timeoutMs: 300 });
      return response ? [response] : [];
    });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(result.diagnostic.status).toBe('timeout');
  });

  it('reports auth and quota failures instead of an empty result', async () => {
    const auth = await runSource('Auth', async () =>
      (await trackedFetchText(`${baseUrl}/forbidden`, {})) ? [1] : [],
    );
    const quota = await runSource('Quota', async () =>
      (await trackedFetchText(`${baseUrl}/quota`, {})) ? [1] : [],
    );
    const ok = await runSource('Ok', async () =>
      (await trackedFetchText(`${baseUrl}/ok`, {})) ? [] : [],
    );
    expect(auth.diagnostic.status).toBe('auth');
    expect(quota.diagnostic.status).toBe('quota');
    expect(ok.diagnostic.status).toBe('empty');
    expect(quota.diagnostic.detail).toBe('HTTP 429: slow down');
    expect(ok.diagnostic.detail).toBeUndefined();
  });

  it('reports a redacted provider message for a rejected key', async () => {
    const rejected = await runSource('Keyed', async () =>
      (await trackedFetchText(`${baseUrl}/invalid-key`, {})) ? [1] : [],
    );
    expect(rejected.diagnostic.status).toBe('auth');
    expect(rejected.diagnostic.detail).toBe(
      'HTTP 401: Invalid API key [redacted]. See https://x.test/k',
    );
    expect(rejected.diagnostic.detail).not.toContain('s3cret');
    expect(redactProviderMessage('{"message":"Forbidden"}')).toBe('Forbidden');
  });

  it('lists which hosts failed inside a source, without URLs', async () => {
    const run = createSearchRun({ deadlineMs: 5000 });
    const { diagnostic } = await withSearchRun(run, () =>
      runSource('Company career sites', async () => {
        recordFailure('timeout', 'https://a.example/x?token=s3cret');
        recordFailure('timeout', 'a.example');
        recordFailure('error', 'https://www.b.example/y', 404);
        await trackedFetchText(`${baseUrl}/forbidden`, {});
        return ['one result'];
      }),
    );
    run.dispose();
    expect(diagnostic.failures).toEqual([
      { target: 'a.example', kind: 'timeout', count: 2 },
      { target: 'b.example', kind: 'error', status: 404, count: 1 },
      { target: '127.0.0.1', kind: 'auth', status: 403, count: 1 },
    ]);
    expect(JSON.stringify(diagnostic)).not.toContain('s3cret');
  });

  it('omits the failure list when nothing failed and caps it at ten hosts', async () => {
    const run = createSearchRun({ deadlineMs: 5000 });
    const clean = await withSearchRun(run, () => runSource('Clean', async () => ['x']));
    expect('failures' in clean.diagnostic).toBe(false);
    const noisy = await withSearchRun(run, () =>
      runSource('Noisy', async () => {
        for (let i = 0; i < 14; i += 1) recordFailure('error', `host${i}.example`, 500);
        return [];
      }),
    );
    run.dispose();
    expect(noisy.diagnostic.failures).toHaveLength(10);
  });

  it('reads provider keys without pasted whitespace or wrapping quotes', () => {
    vi.stubEnv('TEST_PROVIDER_KEY', '  "abc123"\n');
    expect(providerSecret('TEST_PROVIDER_KEY')).toBe('abc123');
    vi.stubEnv('TEST_PROVIDER_KEY', "'xyz'");
    expect(providerSecret('TEST_PROVIDER_KEY')).toBe('xyz');
    vi.stubEnv('TEST_PROVIDER_KEY', ' plain ');
    expect(providerSecret('TEST_PROVIDER_KEY')).toBe('plain');
    vi.stubEnv('TEST_PROVIDER_KEY', '""');
    expect(providerSecret('TEST_PROVIDER_KEY')).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it('enforces the run deadline on a source that never settles and keeps finished sources', async () => {
    const run = createSearchRun({ deadlineMs: 200 });
    const [slow, fast] = await withSearchRun(run, () =>
      Promise.all([
        runSource('Hung', () => new Promise<number[]>(() => undefined)),
        runSource('Fast', async () => [1, 2, 3]),
      ]),
    );
    run.dispose();
    expect(slow.diagnostic.status).toBe('timeout');
    expect(fast.results).toEqual([1, 2, 3]);
    const summary = summarizeDiagnostics([slow.diagnostic, fast.diagnostic], 3, false);
    expect(summary.outcome).toBe('partial');
    expect(summary.failedSources).toEqual(['Hung']);
  });

  it('distinguishes no matches, all failed, timeouts and unconfigured sources', () => {
    const base = { results: 0, requests: 1, failedRequests: 0, durationMs: 1 };
    expect(
      summarizeDiagnostics([{ ...base, source: 'A', status: 'empty' }], 0, false).outcome,
    ).toBe('no_matches');
    expect(
      summarizeDiagnostics(
        [
          { ...base, source: 'A', status: 'error', failedRequests: 1 },
          { ...base, source: 'B', status: 'auth', failedRequests: 1 },
          { ...base, source: 'C', status: 'not_configured', requests: 0 },
        ],
        0,
        false,
      ),
    ).toMatchObject({
      outcome: 'all_failed',
      failedSources: ['A'],
      unconfiguredSources: ['B', 'C'],
    });
    // A rejected API key is a configuration problem, not a per-search outage:
    // it is reported, but does not flag every search as partial.
    expect(
      summarizeDiagnostics(
        [
          { ...base, source: 'A', status: 'ok', results: 3 },
          { ...base, source: 'Keyed', status: 'auth', failedRequests: 1 },
        ],
        3,
        false,
      ),
    ).toMatchObject({ outcome: 'results', unconfiguredSources: ['Keyed'] });
    expect(
      summarizeDiagnostics(
        [{ ...base, source: 'A', status: 'timeout', failedRequests: 1 }],
        0,
        false,
      ).outcome,
    ).toBe('timeout');
    // Best-effort crawls failing does not make a search "partial".
    expect(
      summarizeDiagnostics(
        [
          { ...base, source: 'A', status: 'ok', results: 3 },
          { ...base, source: 'Crawl', status: 'error', failedRequests: 1, bestEffort: true },
        ],
        3,
        false,
      ).outcome,
    ).toBe('results');
  });
});

describe('searchInternshipsDetailed end to end (mocked providers)', () => {
  it('reports all_failed when every source errors, instead of "no matches"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream down', { status: 500 })),
    );
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const { __setSimplifyCacheForTests } = await import('@/lib/search/simplify-listings');
    __setSimplifyCacheForTests(null);
    const response = await searchInternshipsDetailed(
      { query: 'software engineering' },
      { deadlineMs: 3000 },
    );
    expect(response.results).toEqual([]);
    expect(response.diagnostics.outcome).toBe('all_failed');
    expect(response.diagnostics.unconfiguredSources).toEqual(
      expect.arrayContaining(['JSearch', 'Adzuna', 'Google Jobs']),
    );
  });

  it('returns completed-source results with a partial outcome when other sources fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream down', { status: 503 })),
    );
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const { __setSimplifyCacheForTests } = await import('@/lib/search/simplify-listings');
    __setSimplifyCacheForTests([
      {
        id: 's1',
        title: 'Software Engineering Intern',
        company: 'Acme',
        url: 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Austin/SWE-Intern_R1',
        locations: ['Austin, TX'],
        terms: ['Summer 2027'],
        datePosted: Math.floor(Date.now() / 1000) - 86400,
        category: 'Software',
      },
      {
        id: 's2',
        title: 'Software Engineering Intern',
        company: 'Maple',
        url: 'https://maple.example/jobs/2',
        locations: ['Remote in Canada'],
        terms: ['Summer 2027'],
        datePosted: Math.floor(Date.now() / 1000) - 86400,
        category: 'Software',
      },
      {
        id: 's3',
        title: 'Mechanical Engineering Intern',
        company: 'Acme',
        url: 'https://acme.example/jobs/3',
        locations: ['Austin, TX'],
        terms: ['Summer 2027'],
        datePosted: Math.floor(Date.now() / 1000) - 86400,
        category: 'Hardware',
      },
    ]);
    const response = await searchInternshipsDetailed({ query: 'swe' }, { deadlineMs: 3000 });
    expect(response.results.map((result) => result.company)).toEqual(['Acme']);
    expect(response.results[0]?.title).toBe('Software Engineering Intern');
    expect(response.results[0]?.source).toBe('SimplifyJobs');
    expect(response.diagnostics.outcome).toBe('partial');
    const simplify = response.diagnostics.sources.find(
      (source) => source.source === 'SimplifyJobs',
    );
    expect(simplify?.status).toBe('ok');
  });

  it('answers within the deadline even when a provider hangs', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      ),
    );
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const { __setSimplifyCacheForTests } = await import('@/lib/search/simplify-listings');
    __setSimplifyCacheForTests(null);
    const started = Date.now();
    const response = await searchInternshipsDetailed(
      { query: 'data analytics' },
      { deadlineMs: 500 },
    );
    expect(Date.now() - started).toBeLessThan(2500);
    expect(response.diagnostics.outcome).toBe('timeout');
  });

  it('applies natural-language location and correction', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 404 })),
    );
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const { __setSimplifyCacheForTests } = await import('@/lib/search/simplify-listings');
    __setSimplifyCacheForTests([
      {
        id: 'n1',
        title: 'Data Science Intern',
        company: 'Acme',
        url: 'https://boards.greenhouse.io/acme/jobs/9',
        locations: ['NYC'],
        terms: ['Summer 2027'],
        datePosted: Math.floor(Date.now() / 1000) - 3600,
      },
      {
        id: 'n2',
        title: 'Data Science Intern',
        company: 'Beta',
        url: 'https://boards.greenhouse.io/beta/jobs/9',
        locations: ['Chicago, IL'],
        terms: ['Summer 2027'],
        datePosted: Math.floor(Date.now() / 1000) - 3600,
      },
    ]);
    const response = await searchInternshipsDetailed(
      { query: 'data sciense internship in New York, $5000+/month' },
      { deadlineMs: 3000 },
    );
    expect(response.interpretation.location).toBe('New York');
    expect(response.interpretation.corrections).toEqual([{ from: 'sciense', to: 'science' }]);
    expect(response.results.map((result) => result.company)).toEqual(['Acme']);
  });
});

describe('widening a thin search (mocked providers)', () => {
  /** Keyed providers answer empty pages; returns the provider requests made, in order. */
  function stubProviders(options: { nextPage: boolean }): string[] {
    vi.stubEnv('SERPAPI_API_KEY', 'test-serp-key');
    vi.stubEnv('JSEARCH_API_KEY', 'test-jsearch-key');
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.hostname === 'serpapi.com' && url.searchParams.get('engine') === 'google_jobs') {
          calls.push(`google:${url.searchParams.get('next_page_token') ?? 'page1'}`);
          return Response.json({
            jobs_results: [],
            ...(options.nextPage ? { serpapi_pagination: { next_page_token: 'serp-page-2' } } : {}),
          });
        }
        if (url.hostname === 'api.openwebninja.com') {
          calls.push(
            `jsearch:${url.searchParams.get('cursor') ?? 'page1'}:${url.searchParams.get('query')}`,
          );
          return Response.json({
            status: 'OK',
            data: { cursor: options.nextPage ? 'jsearch-page-2' : null, jobs: [] },
          });
        }
        return new Response('[]', { status: 404 });
      }),
    );
    return calls;
  }

  async function seedPool() {
    const { __setSimplifyCacheForTests } = await import('@/lib/search/simplify-listings');
    const listing = (id: string, title: string) => ({
      id,
      title,
      company: `Company ${id}`,
      url: `https://boards.greenhouse.io/company${id}/jobs/${id}`,
      locations: ['Miami, FL'],
      terms: ['Summer 2027'],
      datePosted: Math.floor(Date.now() / 1000) - 86400,
    });
    __setSimplifyCacheForTests([
      listing('w1', 'Accounting Intern'),
      listing('w2', 'Finance Intern'),
      listing('w3', 'Mechanical Engineering Intern'),
    ]);
  }

  it('makes no extra provider requests unless widening is asked for', async () => {
    const calls = stubProviders({ nextPage: true });
    await seedPool();
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const response = await searchInternshipsDetailed({ query: 'accounting' }, { deadlineMs: 9000 });
    expect(response.results.map((result) => result.title)).toEqual(['Accounting Intern']);
    expect(response.interpretation.widenedWith).toBeUndefined();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.includes('page1'))).toBe(true);
  });

  it('adds one Google Jobs page and at most three JSearch requests when thin', async () => {
    const calls = stubProviders({ nextPage: true });
    await seedPool();
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const response = await searchInternshipsDetailed(
      { query: 'accounting', widen: true },
      { deadlineMs: 9000 },
    );
    expect(response.results.map((result) => result.title)).toEqual([
      'Accounting Intern',
      'Finance Intern',
    ]);
    expect(response.results[1]?.relevance).toBe('related');
    expect(response.interpretation.widenedWith).toEqual(['finance']);

    const baseline = stubProviders({ nextPage: true });
    await searchInternshipsDetailed({ query: 'accounting' }, { deadlineMs: 9000 });
    const extra = calls.slice(baseline.length);
    expect(calls.slice(0, baseline.length).sort()).toEqual([...baseline].sort());
    expect(extra.filter((call) => call.startsWith('google:'))).toEqual(['google:serp-page-2']);
    const extraJSearch = extra.filter((call) => call.startsWith('jsearch:'));
    expect(extraJSearch.length).toBeLessThanOrEqual(3);
    expect(extraJSearch.filter((call) => call.startsWith('jsearch:jsearch-page-2:'))).toHaveLength(
      1,
    );
    expect(extraJSearch.some((call) => /^jsearch:page1:finance internship/.test(call))).toBe(true);
    const widenedSources = response.diagnostics.sources.map((source) => source.source);
    expect(widenedSources).toEqual(
      expect.arrayContaining(['Google Jobs (more results)', 'JSearch (more results)']),
    );
  });

  it('skips the second page for a provider that returned no next-page token', async () => {
    const calls = stubProviders({ nextPage: false });
    await seedPool();
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    await searchInternshipsDetailed({ query: 'accounting', widen: true }, { deadlineMs: 9000 });
    expect(calls.filter((call) => call.startsWith('google:') && !call.includes('page1'))).toEqual(
      [],
    );
    expect(calls.some((call) => call.startsWith('jsearch:jsearch-page-2'))).toBe(false);
  });

  it('makes the same requests for a company search with or without widening', async () => {
    const withWiden = stubProviders({ nextPage: true });
    await seedPool();
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const widened = await searchInternshipsDetailed(
      { query: 'accounting', company: 'Company w1', widen: true },
      { deadlineMs: 9000 },
    );
    const without = stubProviders({ nextPage: true });
    await searchInternshipsDetailed(
      { query: 'accounting', company: 'Company w1' },
      { deadlineMs: 9000 },
    );
    expect([...withWiden].sort()).toEqual([...without].sort());
    expect(widened.interpretation.widenedWith).toBeUndefined();
  });

  it('does not start extra requests when little of the time budget remains', async () => {
    const calls = stubProviders({ nextPage: true });
    await seedPool();
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const response = await searchInternshipsDetailed(
      { query: 'accounting', widen: true },
      { deadlineMs: 3000 },
    );
    expect(calls.every((call) => call.includes('page1'))).toBe(true);
    // Related fields already in the fetched pool cost nothing and are still shown.
    expect(response.interpretation.widenedWith).toEqual(['finance']);
  });
});
