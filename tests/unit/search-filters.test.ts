// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  __testing,
  type InternshipSearchResult,
  interpretSearchQuery,
  isStaleInternshipResult,
} from '@/lib/search/internships';

const FEB = Date.UTC(2027, 1, 10);

function listing(overrides: Partial<InternshipSearchResult>): InternshipSearchResult {
  return {
    id: 'x',
    title: 'Data Analytics Intern',
    company: 'Acme',
    location: 'Austin, TX',
    applyUrl: 'https://acme.example/jobs/1',
    postedAt: '2027-02-01T00:00:00.000Z',
    source: 'Greenhouse',
    ...overrides,
  };
}

describe('old listings', () => {
  const stale = (overrides: Partial<InternshipSearchResult>, now = FEB) =>
    isStaleInternshipResult(listing(overrides), now);

  it('does not read a year inside a requisition ID or date path as an old season', () => {
    for (const applyUrl of [
      'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Austin/Data-Intern_JR-2026-10442',
      'https://acme.wd5.myworkdayjobs.com/careers/job/Austin/Data-Intern_R2026-104',
      'https://acme.example/careers/2026/11/data-analytics-intern',
      'https://acme.example/jobs/req_2026_00123',
      'https://acme.example/jobs/2026-1187',
    ]) {
      expect(stale({ applyUrl }), applyUrl).toBe(false);
    }
  });

  it('still drops a listing whose title or link names a past year or season', () => {
    expect(stale({ title: 'Data Analytics Intern 2026' })).toBe(true);
    expect(stale({ title: '2026 Data Analytics Internship' })).toBe(true);
    expect(stale({ title: 'Data Analytics Intern (Summer 2026)' })).toBe(true);
    expect(stale({ applyUrl: 'https://acme.example/jobs/data-intern-summer-2026' })).toBe(true);
    expect(stale({ applyUrl: 'https://acme.example/jobs/data-analytics-intern-2026' })).toBe(true);
  });

  it('keeps a listing that names a season still ahead next to an earlier year', () => {
    expect(stale({ title: 'Data Intern, Fall 2026 or Summer 2027' })).toBe(false);
    expect(stale({ title: '2026-2027 Data Internship' })).toBe(false);
    expect(stale({ title: 'JR 2026 Summer 2027 Data Intern' })).toBe(false);
  });

  it('keeps a role posted early for a season still ahead, and drops other old postings', () => {
    const postedAt = '2026-07-20T00:00:00.000Z';
    expect(stale({ postedAt })).toBe(true);
    expect(stale({ postedAt, terms: ['Summer 2027'] })).toBe(false);
    expect(stale({ postedAt, title: 'Data Intern - Summer 2027' })).toBe(false);
    expect(stale({ postedAt, terms: ['Summer 2026'] })).toBe(true);
    // The season is over: June 2027 roles are no longer ahead in September 2027.
    expect(stale({ postedAt, terms: ['Summer 2027'] }, Date.UTC(2027, 8, 1))).toBe(true);
  });
});

describe('season badge', () => {
  const season = (overrides: Partial<InternshipSearchResult>) =>
    __testing.seasonSignalForResult(listing(overrides));

  it('uses the stated season before words in the description', () => {
    expect(
      season({ terms: ['Fall 2027'], description: 'You may work with the summer team.' }),
    ).toBe('fall');
    expect(season({ title: 'Data Intern - Fall 2027', description: 'You may travel.' })).toBe(
      'fall',
    );
    expect(season({ terms: ['Spring 2027'], description: 'Runs until summer.' })).toBeUndefined();
  });

  it('matches whole words only', () => {
    for (const description of [
      'You may support key decisions.',
      'Separate teams, one mission.',
      'Responsibilities fall within the finance team.',
      'Applications close October 31.',
    ]) {
      expect(season({ description }), description).toBeUndefined();
    }
  });

  it('reads a season or a month range from the description', () => {
    expect(season({ description: 'A 10-week summer program.' })).toBe('summer');
    expect(season({ description: 'Runs June 7 to August 13.' })).toBe('summer');
    expect(season({ description: 'Runs May through August 2027.' })).toBe('summer');
    expect(season({ description: 'Our fall internship is paid.' })).toBe('fall');
    expect(season({ description: 'Runs September - December.' })).toBe('fall');
  });
});

describe('places typed without "in"', () => {
  it.each([
    ['product management miami', 'miami', 'product management'],
    ['data analytics internship nyc', 'nyc', 'data analytics internship'],
    ['marketing intern new york summer 2027', 'new york', 'marketing intern summer 2027'],
    ['finance chicago, il', 'chicago, il', 'finance'],
    ['Data science internships Austin TX', 'Austin TX', 'Data science internships'],
    ['business analyst florida', 'florida', 'business analyst'],
    ['Miami product management internship', 'Miami', 'product management internship'],
    ['new york city marketing', 'new york city', 'marketing'],
    ['marketing internship - Boston', 'Boston', 'marketing internship'],
    ['HR NYC', 'NYC', 'HR'],
    ['supply chain cleveland', 'cleveland', 'supply chain'],
  ])('%s', (query, location, roleQuery) => {
    const read = interpretSearchQuery(query);
    expect(read.location).toBe(location);
    expect(read.roleQuery).toBe(roleQuery);
  });

  it('searches every internship in a place when only the place is typed', () => {
    expect(interpretSearchQuery('miami')).toMatchObject({
      location: 'miami',
      roleQuery: 'internship',
    });
    expect(interpretSearchQuery('NYC internships').location).toBe('NYC');
  });

  it('does not take a place out of an employer or school name', () => {
    for (const query of [
      'Boston Consulting Group',
      'boston consulting group internship',
      'Boston Scientific marketing',
      'New York Life data analytics',
      'New York Times',
      'Texas Instruments finance',
      'University of Miami',
      'Federal Reserve Bank of Chicago',
      'Port of Miami',
      'Florida State marketing',
      'Virginia Tech',
      'Bank of New York',
      'JCC Greater Boston',
      'Port Authority NY NJ',
    ]) {
      expect(interpretSearchQuery(query).location, query).toBeNull();
      expect(interpretSearchQuery(query).roleQuery, query).toBe(query);
    }
  });

  it('leaves role words that look like state codes alone', () => {
    for (const query of ['IT', 'data analyst IN', 'HR or PR', 'public relations PR', 'me']) {
      expect(interpretSearchQuery(query).location, query).toBeNull();
    }
  });
});
