// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  __setCoawpCacheForTests,
  loadCoawpListings,
  parseCoawpListings,
} from '@/lib/search/coawp-listings';

const raw = {
  id: '087ffecb-e23f-4121-91fb-5cdf78cc0232',
  company: 'Acme',
  title: 'Business Analytics Intern',
  type: 'internship',
  category: 'data_analytics',
  field: 'data',
  terms: ['Summer 2027'],
  locations: ['Miami, FL'],
  work_mode: 'hybrid',
  posted: '2026-12-20',
  apply_url: 'https://job-boards.greenhouse.io/acme/jobs/1?utm_source=coawp',
};

afterEach(() => {
  vi.unstubAllGlobals();
  __setCoawpCacheForTests(null);
});

describe('coawp listings', () => {
  it('reads a listing without adding anything the list did not say', () => {
    expect(parseCoawpListings([raw])).toEqual([
      {
        id: raw.id,
        title: 'Business Analytics Intern',
        company: 'Acme',
        url: 'https://job-boards.greenhouse.io/acme/jobs/1',
        locations: ['Miami, FL'],
        terms: ['Summer 2027'],
        datePosted: Date.UTC(2026, 11, 20) / 1000,
        category: 'Data analytics',
        modality: 'hybrid',
      },
    ]);
    const [bare] = parseCoawpListings([
      { ...raw, terms: [], work_mode: 'unknown', posted: 'soon', category: 'other' },
    ]);
    expect(bare).toMatchObject({ terms: [], datePosted: null });
    expect(bare?.modality).toBeUndefined();
    expect(bare?.category).toBeUndefined();
  });

  it('skips campus jobs, placeholder titles, unusable links and mislabelled city jobs', () => {
    expect(
      parseCoawpListings([
        { ...raw, type: 'student_job' },
        { ...raw, title: 'UNAVAILABLE' },
        { ...raw, apply_url: 'javascript:alert(1)' },
        { ...raw, apply_url: undefined },
        // The list names the wrong employer for these (seen December 22, 2026).
        {
          ...raw,
          company: 'Tools for Humanity',
          apply_url: 'https://jobs.smartrecruiters.com/CityOfNewYork/3743990017580126-college-aide',
        },
        null,
      ]),
    ).toEqual([]);
    expect(parseCoawpListings({ error: 'nope' })).toEqual([]);
  });

  it('is searched like the other shared list and shows its own source name', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    __setCoawpCacheForTests(
      parseCoawpListings([
        raw,
        { ...raw, id: 'b', locations: ['Seattle, WA'], apply_url: 'https://acme.example/2' },
        {
          ...raw,
          id: 'c',
          title: 'Mechanical Engineering Intern',
          category: 'engineering',
          apply_url: 'https://acme.example/3',
        },
      ]),
    );
    const { searchInternshipsDetailed } = await import('@/lib/search/internships');
    const response = await searchInternshipsDetailed(
      { query: 'business analytics', location: 'Miami, FL' },
      { deadlineMs: 3000 },
    );
    expect(response.results).toHaveLength(1);
    expect(response.results[0]).toMatchObject({
      title: 'Business Analytics Intern',
      source: 'coawp',
      modality: 'hybrid',
      terms: ['Summer 2027'],
      seasonMatch: 'summer',
    });
  });

  it('keeps the previous copy when a refresh fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    __setCoawpCacheForTests(parseCoawpListings([raw]), Date.now() - 5 * 60 * 60 * 1000);
    expect(await loadCoawpListings()).toMatchObject({ state: 'ready', stale: true });
  });
});
