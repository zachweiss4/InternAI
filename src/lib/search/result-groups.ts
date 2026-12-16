// Helpers for result cards that stand for one role in several locations.
// Client-safe: no server imports.

import { postingDateTimestamp } from '@/lib/search/result-normalization';

type GroupedResult = { id: string; otherLocations?: Array<{ id: string }> };

/** The card's own id followed by the id of every location folded into it. */
export function groupIds(result: GroupedResult): string[] {
  return [result.id, ...(result.otherLocations ?? []).map((entry) => entry.id)];
}

/** True when the card, or any location folded into it, is in `marked` (saved or applied ids). */
export function isGroupMarked(result: GroupedResult, marked: ReadonlySet<string>): boolean {
  return groupIds(result).some((id) => marked.has(id));
}

type DisplayResult = {
  matchScore?: number;
  rankScore?: number;
  postedAt?: string | null;
  relatedField?: string;
};

/**
 * Order for the results page.  "Most relevant" follows the server's ranking key
 * (the shown percent plus its link and age adjustments); related-field listings
 * always come after direct matches.
 */
export function sortForDisplay<T extends DisplayResult>(
  results: T[],
  sort: 'relevance' | 'newest',
): T[] {
  const rank = (result: T) => result.rankScore ?? result.matchScore ?? 0;
  return [...results].sort((a, b) => {
    const relatedDiff = Number(Boolean(a.relatedField)) - Number(Boolean(b.relatedField));
    if (relatedDiff !== 0) return relatedDiff;
    if (sort === 'newest') {
      const dateDiff = postingDateTimestamp(b.postedAt) - postingDateTimestamp(a.postedAt);
      if (dateDiff !== 0) return dateDiff;
    }
    return rank(b) - rank(a);
  });
}

/**
 * The listing "Mark as Applied" records on a card: the location whose apply
 * link the person opened last, or the card's own listing.
 */
export function appliedTarget(
  result: {
    id: string;
    applyUrl: string;
    otherLocations?: Array<{ id: string; applyUrl: string }>;
  },
  lastOpenedId: string | null,
): { id: string; applyUrl: string } {
  const other = result.otherLocations?.find((entry) => entry.id === lastOpenedId);
  return other
    ? { id: other.id, applyUrl: other.applyUrl }
    : { id: result.id, applyUrl: result.applyUrl };
}
