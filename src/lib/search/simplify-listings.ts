import { type CuratedListing, cleanListingUrl, createCuratedList } from '@/lib/search/curated-list';

/**
 * SimplifyJobs public internship list (https://github.com/SimplifyJobs).
 *
 * A community-maintained, frequently updated list of current internships with
 * direct employer application links (mostly Workday/Greenhouse/Ashby/Lever),
 * locations, posting dates, terms (e.g. "Summer 2027") and an `active` flag.
 * It is free and public; we read the published JSON file (~13 MB), keep source
 * attribution ("SimplifyJobs"), and never present it as exhaustive.
 */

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

export function parseSimplifyListings(raw: unknown): CuratedListing[] {
  if (!Array.isArray(raw)) return [];
  const listings: CuratedListing[] = [];
  for (const item of raw as RawSimplifyListing[]) {
    if (!item || item.active !== true || item.is_visible === false) continue;
    const title = item.title?.trim();
    const company = item.company_name?.trim();
    const url = item.url ? cleanListingUrl(item.url, /simplify/i) : null;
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

const list = createCuratedList({ urls: LISTING_URLS, parse: parseSimplifyListings });

export const loadSimplifyListings = list.load;

/** Test hook. */
export const __setSimplifyCacheForTests = list.setCacheForTests;
