import { runOutsideSearch } from '@/lib/search/source-runtime';

/**
 * SimplifyJobs public internship list (https://github.com/SimplifyJobs).
 *
 * A community-maintained, frequently updated list of current internships with
 * direct employer application links (mostly Workday/Greenhouse/Ashby/Lever),
 * locations, posting dates, terms (e.g. "Summer 2027") and an `active` flag.
 * It is free and public; we read the published JSON file, keep source
 * attribution ("SimplifyJobs"), and never present it as exhaustive.
 *
 * The file is ~13 MB, too large for Next's fetch data cache (2 MB limit), so it
 * is cached in module memory per server instance with a TTL.  A failed refresh
 * keeps serving the previous copy (marked stale) rather than dropping results.
 */

export interface SimplifyListing {
  id: string;
  title: string;
  company: string;
  url: string;
  locations: string[];
  terms: string[];
  datePosted: number | null;
  category?: string;
  sponsorship?: string;
}

interface RawSimplifyListing {
  id?: string;
  title?: string;
  company_name?: string;
  url?: string;
  locations?: string[];
  terms?: string[];
  date_posted?: number;
  active?: boolean;
  is_visible?: boolean;
  category?: string;
  sponsorship?: string;
}

const LISTING_URLS = [
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2027-Internships/dev/.github/scripts/listings.json',
  'https://raw.githubusercontent.com/SimplifyJobs/Summer2026-Internships/dev/.github/scripts/listings.json',
];
const TTL_MS = 2 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 25_000;
/** How long a search waits for a cold load before answering without this source. */
export const SIMPLIFY_MAX_WAIT_MS = 4_000;

let cache: { listings: SimplifyListing[]; fetchedAt: number } | null = null;
let inflight: Promise<SimplifyListing[] | null> | null = null;

function cleanUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    for (const key of [...url.searchParams.keys()]) {
      if (
        /^utm_/i.test(key) ||
        (key.toLowerCase() === 'ref' && /simplify/i.test(url.searchParams.get(key) ?? ''))
      ) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function parseSimplifyListings(raw: unknown): SimplifyListing[] {
  if (!Array.isArray(raw)) return [];
  const listings: SimplifyListing[] = [];
  for (const item of raw as RawSimplifyListing[]) {
    if (!item || item.active !== true || item.is_visible === false) continue;
    const title = item.title?.trim();
    const company = item.company_name?.trim();
    const url = item.url ? cleanUrl(item.url) : null;
    if (!title || !company || !url || !item.id) continue;
    listings.push({
      id: item.id,
      title,
      company,
      url,
      locations: (item.locations ?? []).filter(
        (value) => typeof value === 'string' && value.trim(),
      ),
      terms: (item.terms ?? []).filter((value) => typeof value === 'string' && value.trim()),
      datePosted:
        typeof item.date_posted === 'number' && Number.isFinite(item.date_posted)
          ? item.date_posted
          : null,
      category: item.category,
      sponsorship: item.sponsorship,
    });
  }
  return listings;
}

async function fetchListings(): Promise<SimplifyListing[] | null> {
  for (const url of LISTING_URLS) {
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
      const listings = parseSimplifyListings(JSON.parse(await res.text()));
      if (listings.length > 0) return listings;
    } catch {
      // Try the next URL; the caller reports the failure.
    }
  }
  return null;
}

export type SimplifyLoad =
  | { state: 'ready'; listings: SimplifyListing[]; stale: boolean }
  | { state: 'pending' }
  | { state: 'failed' };

function startRefresh(): Promise<SimplifyListing[] | null> {
  // The ~13 MB download is shared by every search on this instance and must
  // not be cancelled when the search that started it finishes.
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
export async function loadSimplifyListings(
  maxWaitMs = SIMPLIFY_MAX_WAIT_MS,
  now = Date.now(),
): Promise<SimplifyLoad> {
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

/** Test hook. */
export function __setSimplifyCacheForTests(
  listings: SimplifyListing[] | null,
  fetchedAt = Date.now(),
) {
  cache = listings ? { listings, fetchedAt } : null;
  inflight = null;
}
