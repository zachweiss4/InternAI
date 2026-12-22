import { type CuratedListing, cleanListingUrl, createCuratedList } from '@/lib/search/curated-list';

/**
 * coawp.com open list of U.S. internships
 * (https://github.com/coawp-com/US-Internships-2027).
 *
 * Read from employers' own job boards and republished every two hours with
 * direct application links.  Licensed CC BY 4.0: free to use with credit, so
 * results keep the "coawp" source label and the search page links to coawp.com.
 */

interface RawCoawpListing {
  id?: string;
  company?: string;
  title?: string;
  /** "internship", "co_op" or "student_job". */
  type?: string;
  category?: string;
  terms?: string[];
  locations?: string[];
  /** "remote", "hybrid", "onsite" or "unknown". */
  work_mode?: string;
  /** YYYY-MM-DD */
  posted?: string;
  apply_url?: string;
}

const LISTING_URLS = [
  'https://raw.githubusercontent.com/coawp-com/US-Internships-2027/main/listings.json',
];

const MODALITIES: Record<string, CuratedListing['modality']> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'on-site',
};

function strings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values.filter(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  );
}

/** "data_analytics" as "Data analytics"; "other" says nothing about the role. */
function categoryLabel(category: string | undefined): string | undefined {
  if (!category || category === 'other') return undefined;
  const words = category.replaceAll('_', ' ').trim();
  return words ? words[0]?.toUpperCase() + words.slice(1) : undefined;
}

function postedSeconds(posted: string | undefined): number | null {
  if (!posted || !/^\d{4}-\d{2}-\d{2}$/.test(posted)) return null;
  const time = Date.parse(`${posted}T00:00:00Z`);
  return Number.isFinite(time) ? time / 1000 : null;
}

/** City and county job boards are listed under an unrelated company, so the employer is wrong. */
function hasWrongEmployer(company: string, url: string): boolean {
  return /\/(?:city|county)(?:of|and)/i.test(url) && !/\b(?:city|county)\b/i.test(company);
}

export function parseCoawpListings(raw: unknown): CuratedListing[] {
  if (!Array.isArray(raw)) return [];
  const listings: CuratedListing[] = [];
  for (const item of raw as Array<RawCoawpListing | null>) {
    if (!item || (item.type !== 'internship' && item.type !== 'co_op')) continue;
    const title = item.title?.trim();
    const company = item.company?.trim();
    const url = item.apply_url ? cleanListingUrl(item.apply_url, /coawp/i) : null;
    if (!title || !company || !url || !item.id) continue;
    if (title.toUpperCase() === 'UNAVAILABLE' || hasWrongEmployer(company, url)) continue;
    const category = categoryLabel(item.category);
    const modality = MODALITIES[item.work_mode ?? ''];
    listings.push({
      id: item.id,
      title,
      company,
      url,
      locations: strings(item.locations),
      terms: strings(item.terms),
      datePosted: postedSeconds(item.posted),
      ...(category ? { category } : {}),
      ...(modality ? { modality } : {}),
    });
  }
  return listings;
}

const list = createCuratedList({ urls: LISTING_URLS, parse: parseCoawpListings });

export const loadCoawpListings = list.load;

/** Test hook. */
export const __setCoawpCacheForTests = list.setCacheForTests;
