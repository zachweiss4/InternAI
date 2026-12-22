import { runOutsideSearch } from '@/lib/search/source-runtime';

/**
 * Shared loader for public internship lists that are published as one JSON
 * file.  The files are too large for Next's fetch data cache (2 MB limit), so
 * each is kept in module memory per server instance with a TTL.  A failed
 * refresh keeps serving the previous copy (marked stale) rather than dropping
 * results.
 */

export interface CuratedListing {
  id: string;
  title: string;
  company: string;
  url: string;
  locations: string[];
  /** Seasons as the list wrote them, e.g. "Summer 2027". */
  terms: string[];
  /** Unix seconds. */
  datePosted: number | null;
  category?: string;
  sponsorship?: string;
  /** Only when the list states it. */
  modality?: 'remote' | 'hybrid' | 'on-site';
}

export type CuratedLoad =
  | { state: 'ready'; listings: CuratedListing[]; stale: boolean }
  | { state: 'pending' }
  | { state: 'failed' };

const TTL_MS = 2 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 25_000;
/** How long a search waits for a cold load before answering without the list. */
export const CURATED_LIST_MAX_WAIT_MS = 4_000;

/** The employer's link without the list's own tracking parameters, or null if it is not a web link. */
export function cleanListingUrl(raw: string, refPattern: RegExp): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    for (const key of [...url.searchParams.keys()]) {
      if (
        /^utm_/i.test(key) ||
        (key.toLowerCase() === 'ref' && refPattern.test(url.searchParams.get(key) ?? ''))
      ) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function createCuratedList(options: {
  /** Tried in order until one returns listings. */
  urls: string[];
  parse: (raw: unknown) => CuratedListing[];
}) {
  let cache: { listings: CuratedListing[]; fetchedAt: number } | null = null;
  let inflight: Promise<CuratedListing[] | null> | null = null;

  async function fetchListings(): Promise<CuratedListing[] | null> {
    for (const url of options.urls) {
      try {
        const res = await fetch(url, {
          cache: 'no-store',
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) {
          await res.body?.cancel().catch(() => undefined);
          continue;
        }
        const listings = options.parse(JSON.parse(await res.text()));
        if (listings.length > 0) return listings;
      } catch {
        // Try the next URL; the caller reports the failure.
      }
    }
    return null;
  }

  function startRefresh(): Promise<CuratedListing[] | null> {
    // The download is shared by every search on this instance and must not be
    // cancelled when the search that started it finishes.
    inflight ??= runOutsideSearch(() =>
      fetchListings()
        .then((fresh) => {
          if (fresh) cache = { listings: fresh, fetchedAt: Date.now() };
          return fresh;
        })
        .finally(() => {
          inflight = null;
        }),
    );
    return inflight;
  }

  /**
   * Returns the cached list.  An expired copy is served immediately while it is
   * refreshed in the background.  With no copy at all, waits at most
   * `maxWaitMs` so a cold instance does not hold every search for the download.
   */
  async function load(
    maxWaitMs = CURATED_LIST_MAX_WAIT_MS,
    now = Date.now(),
  ): Promise<CuratedLoad> {
    if (cache && now - cache.fetchedAt < TTL_MS) {
      return { state: 'ready', listings: cache.listings, stale: false };
    }
    const refresh = startRefresh();
    if (cache) return { state: 'ready', listings: cache.listings, stale: true };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = await Promise.race([
      refresh,
      new Promise<'pending'>((resolve) => {
        timer = setTimeout(() => resolve('pending'), maxWaitMs);
      }),
    ]);
    clearTimeout(timer);
    if (waited === 'pending') return { state: 'pending' };
    return waited ? { state: 'ready', listings: waited, stale: false } : { state: 'failed' };
  }

  function setCacheForTests(listings: CuratedListing[] | null, fetchedAt = Date.now()) {
    cache = listings ? { listings, fetchedAt } : null;
    inflight = null;
  }

  return { load, setCacheForTests };
}
