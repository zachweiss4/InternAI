// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  SEARCH_CACHE_MAX_ENTRIES,
  SEARCH_CACHE_TTL_MS,
  searchCacheKey,
} from '@/lib/search/internships';
import { createTtlCache } from '@/lib/search/result-cache';

describe('createTtlCache', () => {
  it('returns an entry with its age until the time limit, then drops it', () => {
    let now = 1_000;
    const cache = createTtlCache<string>({ ttlMs: 30 * 60_000, maxEntries: 20, now: () => now });
    cache.set('a', 'first');
    now += 29 * 60_000;
    expect(cache.get('a')).toEqual({ value: 'first', ageMs: 29 * 60_000 });
    now += 60_000;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size()).toBe(0);
  });

  it('evicts the oldest entry at the size limit', () => {
    const cache = createTtlCache<number>({ ttlMs: 60_000, maxEntries: 20, now: () => 0 });
    for (let index = 1; index <= 21; index += 1) cache.set(`key-${index}`, index);
    expect(cache.size()).toBe(20);
    expect(cache.get('key-1')).toBeUndefined();
    expect(cache.get('key-2')?.value).toBe(2);
    expect(cache.get('key-21')?.value).toBe(21);
  });

  it('replaces a key without growing', () => {
    const cache = createTtlCache<number>({ ttlMs: 60_000, maxEntries: 2, now: () => 0 });
    cache.set('a', 1);
    cache.set('a', 2);
    expect(cache.size()).toBe(1);
    expect(cache.get('a')?.value).toBe(2);
  });
});

describe('searchCacheKey', () => {
  it('uses 30 minutes and 20 entries', () => {
    expect(SEARCH_CACHE_TTL_MS).toBe(30 * 60_000);
    expect(SEARCH_CACHE_MAX_ENTRIES).toBe(20);
  });

  it('ignores case and spacing in the query', () => {
    expect(searchCacheKey({ query: ' Data  Analytics ' })).toBe(
      searchCacheKey({ query: 'data analytics' }),
    );
  });

  it('separates searches that fetch different listings', () => {
    const base = searchCacheKey({ query: 'data analytics' });
    expect(searchCacheKey({ query: 'data analytics', location: 'Miami, FL' })).not.toBe(base);
    expect(searchCacheKey({ query: 'data analytics', includeNonUs: true })).not.toBe(base);
    expect(searchCacheKey({ query: 'data analytics', company: 'Stripe' })).not.toBe(base);
    expect(searchCacheKey({ query: 'data analytics', season: 'fall' })).not.toBe(base);
    expect(searchCacheKey({ query: 'data analytics', widen: true })).not.toBe(base);
  });

  it('keeps searches in other alphabets and with symbols apart', () => {
    const keys = ['маркетинг', 'программист', '实习 数据', 'c++', 'c#', 'c'].map((query) =>
      searchCacheKey({ query }),
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(searchCacheKey({ query: 'marketing', company: 'Яндекс' })).not.toBe(
      searchCacheKey({ query: 'marketing' }),
    );
  });

  it('never depends on the profile, sort order or limit', () => {
    const base = searchCacheKey({ query: 'data analytics' });
    expect(searchCacheKey({ query: 'data analytics', profile: { skills: 'python' } })).toBe(base);
    expect(searchCacheKey({ query: 'data analytics', profile: { skills: 'excel' } })).toBe(base);
    expect(searchCacheKey({ query: 'data analytics', sort: 'newest', limit: 5 })).toBe(base);
  });
});
