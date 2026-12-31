// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { __testing } from '@/lib/search/internships';
import { __setSimplifyCacheForTests, loadSimplifyListings } from '@/lib/search/simplify-listings';

afterEach(() => {
  vi.unstubAllGlobals();
  __setSimplifyCacheForTests(null);
});

describe('search performance regressions (found after the first deploy)', () => {
  it('scores ~5,000 listings quickly', () => {
    // Production broad searches score ~5,000 board results. Before memoizing
    // location classification and query intents this took ~5 s of CPU and
    // pushed every search to its 20 s deadline.
    const titles = [
      'Software Engineering Intern',
      'Data Science Intern',
      'Mechanical Engineering Intern',
    ];
    const locations = [
      'San Francisco, CA',
      'Toronto, ON',
      'Remote - US',
      'Bengaluru, Karnataka, IND',
    ];
    const raw = Array.from({ length: 5000 }, (_, i) => ({
      id: `r${i}`,
      title: `${titles[i % titles.length]} ${i % 50}`,
      company: `Company ${i % 300}`,
      location: `${locations[i % locations.length]} ${i % 97}`,
      applyUrl: `https://boards.greenhouse.io/company${i % 300}/jobs/${100000 + i}`,
      source: 'Greenhouse' as const,
      postedAt: new Date().toISOString(),
      description: 'Summer 2027 internship for students. You will build software and analyze data.',
      matchScore: 50,
    }));
    const started = performance.now();
    __testing.filterLikeSearch(raw, { query: 'software engineering', sort: 'relevance' });
    expect(performance.now() - started).toBeLessThan(2500);
  });

  it('summarises only the start of a long description, with the same text as cleaning all of it', () => {
    const words = 'Build dashboards &amp; reports with the analytics team.&nbsp; ';
    const long = `<div class="job"><p>${words.repeat(200)}</p></div>`;
    const cleaned = 'Build dashboards & reports with the analytics team. '.repeat(200);
    expect(__testing.stripHtml(long)).toBe(cleaned.slice(0, 500));
    // Mostly markup, or a style block that runs past the start: the whole text is needed.
    expect(__testing.stripHtml(`${'<br class="spacer">'.repeat(300)}Hello`)).toBe('Hello');
    expect(__testing.stripHtml(`<style>${'a{b:c}'.repeat(500)}</style>Hello`)).toBe('Hello');
  });

  it('does not hold a search for a cold SimplifyJobs download', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const started = Date.now();
    const load = await loadSimplifyListings(100);
    expect(load.state).toBe('pending');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('serves an expired copy immediately while refreshing in the background', async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    __setSimplifyCacheForTests(
      [
        {
          id: '1',
          title: 'Software Engineering Intern',
          company: 'Acme',
          locations: ['Austin, TX'],
          url: 'https://boards.greenhouse.io/acme/jobs/1',
          datePosted: Date.now() / 1000,
          terms: ['Summer 2027'],
          category: 'Software',
          sponsorship: '',
        },
      ] as never,
      Date.now() - 3 * 60 * 60 * 1000,
    );
    const load = await loadSimplifyListings(5000);
    expect(load).toMatchObject({ state: 'ready', stale: true });
    expect(fetchMock).toHaveBeenCalled();
  });
});
