// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

let matchesLocationFilter: typeof import('@/lib/search/internships').matchesLocationFilter;
let matchesSearchLocationPolicy: typeof import('@/lib/search/internships').matchesSearchLocationPolicy;

beforeAll(async () => {
  ({ matchesLocationFilter, matchesSearchLocationPolicy } = await import(
    '@/lib/search/internships'
  ));
});

describe('United States location filtering', () => {
  it('keeps U.S. and remote listings', () => {
    expect(matchesLocationFilter('New York, NY', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Remote', 'United States', 'remote')).toBe(true);
  });

  it('keeps ambiguous company-site locations instead of hiding valid U.S. jobs', () => {
    expect(matchesLocationFilter('Mountain View', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('See posting', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Multiple locations', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Location flexible', 'United States', 'hybrid')).toBe(true);
  });

  it('rejects explicitly foreign locations', () => {
    expect(matchesLocationFilter('Toronto, Canada', 'United States', 'on-site')).toBe(false);
    expect(matchesLocationFilter('London, United Kingdom', 'United States', 'on-site')).toBe(false);
    expect(matchesLocationFilter('FR-Paris', 'United States', 'on-site')).toBe(false);
    expect(matchesLocationFilter('Canada', 'United States', 'remote')).toBe(false);
    expect(matchesLocationFilter('Bangalore, India', 'United States', 'on-site')).toBe(false);
  });

  // Policy change (2026-12-14): remote/hybrid work explicitly restricted to another
  // country is not evidence that U.S. applicants qualify, so it is excluded from
  // U.S. searches. Genuinely uncertain wording (no named place) is still kept.
  it('excludes remote/hybrid roles explicitly restricted to a foreign country', () => {
    expect(matchesLocationFilter('Remote - Canada', 'United States', 'remote')).toBe(false);
    expect(matchesLocationFilter('Hybrid - Toronto, Canada', 'United States', 'hybrid')).toBe(
      false,
    );
    // Every place named is in the U.K.; "Multiple locations" is scoped to it.
    expect(
      matchesLocationFilter('Multiple locations: London, United Kingdom', 'United States'),
    ).toBe(false);
  });

  it('keeps genuinely uncertain or region-wide locations', () => {
    expect(matchesLocationFilter('Americas', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Multiple locations', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Remote', 'United States', 'remote')).toBe(true);
    expect(matchesLocationFilter('North America', 'United States', 'remote')).toBe(true);
  });

  it('does not treat U.S. cities containing country-name fragments as foreign', () => {
    expect(matchesLocationFilter('Indianapolis, IN', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('Indianapolis', 'United States', 'on-site')).toBe(true);
    expect(matchesSearchLocationPolicy('Indianapolis, IN', {}, 'on-site')).toBe(true);
  });

  it('does not treat U.S. state-code prefixes as foreign country codes', () => {
    expect(matchesLocationFilter('CA - San Francisco', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('CO - Denver', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('IN - Indianapolis', 'United States', 'on-site')).toBe(true);
    expect(matchesLocationFilter('GB - London', 'United States', 'on-site')).toBe(false);
  });

  it('keeps state filters strict', () => {
    expect(matchesLocationFilter('Miami, FL', 'Florida', 'on-site')).toBe(true);
    expect(matchesLocationFilter('See posting', 'Florida', 'on-site')).toBe(false);
  });

  it('treats a state name and its code as the same place after a city', () => {
    // Found live: "business technology" in "Miami, Florida" showed nothing while
    // "Miami, FL" showed five listings.
    const policy = (have: string, want: string) =>
      matchesSearchLocationPolicy(have, { location: want, includeNonUs: false }, 'on-site');
    expect(policy('Miami, FL', 'Miami, Florida')).toBe(true);
    expect(policy('Miami, Florida, United States', 'Miami, FL')).toBe(true);
    expect(policy('Miami, FL', 'Miami Florida')).toBe(true);
    expect(policy('Miami, FL', 'Miami, FL, USA')).toBe(true);
    expect(policy('Austin, TX', 'Austin, Texas')).toBe(true);
    expect(policy('New York, NY', 'New York, New York')).toBe(true);
    expect(policy('Jersey City, NJ', 'Jersey City, New Jersey')).toBe(true);
    expect(policy('Washington, DC', 'Washington, District of Columbia')).toBe(true);
    // Still the city asked for, not the whole state or a same-named city elsewhere.
    expect(policy('Coral Gables, FL', 'Miami, Florida')).toBe(false);
    expect(policy('Orlando, Florida', 'Miami, FL')).toBe(false);
    expect(policy('Miami, OH', 'Miami, Florida')).toBe(false);
    expect(policy('Austin, MN', 'Austin, Texas')).toBe(false);
    expect(policy('Charleston, WV', 'West Virginia')).toBe(true);
    expect(policy('Weston, VA', 'West Virginia')).toBe(false);
  });

  it('understands NYC, SF and LA as the cities they stand for', () => {
    const policy = (have: string, want: string) =>
      matchesSearchLocationPolicy(have, { location: want, includeNonUs: false }, 'on-site');
    expect(policy('New York, NY', 'NYC')).toBe(true);
    expect(policy('San Francisco, CA', 'SF')).toBe(true);
    expect(policy('Los Angeles, CA', 'LA')).toBe(true);
    expect(policy('Austin, TX', 'NYC')).toBe(false);
  });

  it('finds listings that abbreviate the city when the search spells out city and state', () => {
    // Found live: "New York, New York" returned 30 listings and "NYC" 85, because
    // listings written "NYC" did not match a city-and-state filter.
    const policy = (have: string, want: string) =>
      matchesSearchLocationPolicy(have, { location: want, includeNonUs: false }, 'on-site');
    expect(policy('NYC', 'New York, NY')).toBe(true);
    expect(policy('Seattle, WA; SF; LA; NYC', 'New York, New York')).toBe(true);
    expect(policy('SF', 'San Francisco, CA')).toBe(true);
    expect(policy('LA', 'Los Angeles, California')).toBe(true);
    expect(policy('SF', 'New York, NY')).toBe(false);
    expect(policy('Baton Rouge, LA', 'Los Angeles, CA')).toBe(false);
  });

  it('defaults broad searches to U.S. safe results', () => {
    expect(matchesSearchLocationPolicy('Seattle, WA', {}, 'on-site')).toBe(true);
    expect(matchesSearchLocationPolicy('Remote, United States', {}, 'remote')).toBe(true);
    expect(matchesSearchLocationPolicy('See posting', {}, 'on-site')).toBe(true);
    expect(matchesSearchLocationPolicy('Toronto, Canada', {}, 'on-site')).toBe(false);
    expect(matchesSearchLocationPolicy('London, United Kingdom', {}, 'hybrid')).toBe(false);
  });

  it('keeps remote searches U.S. safe unless worldwide is selected', () => {
    expect(matchesSearchLocationPolicy('Remote', { location: 'Remote' }, 'remote')).toBe(true);
    expect(matchesSearchLocationPolicy('Canada', { location: 'Remote' }, 'remote')).toBe(false);
    expect(
      matchesSearchLocationPolicy('Canada', { location: 'Remote', includeNonUs: true }, 'remote'),
    ).toBe(true);
  });

  it('allows outside-U.S. results only when selected intentionally', () => {
    expect(matchesSearchLocationPolicy('Toronto, Canada', { includeNonUs: true }, 'on-site')).toBe(
      true,
    );
    expect(
      matchesSearchLocationPolicy('London, United Kingdom', { location: 'Worldwide' }, 'hybrid'),
    ).toBe(true);
    expect(
      matchesSearchLocationPolicy('London, United Kingdom', { location: 'London' }, 'hybrid'),
    ).toBe(true);
  });

  it('keeps known U.S. city filters U.S. safe', () => {
    expect(matchesSearchLocationPolicy('Boston, MA', { location: 'Boston' }, 'on-site')).toBe(true);
    expect(matchesSearchLocationPolicy('Boston', { location: 'Boston' }, 'on-site')).toBe(true);
    expect(
      matchesSearchLocationPolicy('Boston, United Kingdom', { location: 'Boston' }, 'on-site'),
    ).toBe(false);
    expect(
      matchesSearchLocationPolicy('Seattle, United Kingdom', { location: 'Seattle' }, 'on-site'),
    ).toBe(false);
  });
});
