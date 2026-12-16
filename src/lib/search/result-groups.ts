// Helpers for result cards that stand for one role in several locations.
// Client-safe: no server imports.

type GroupedResult = { id: string; otherLocations?: Array<{ id: string }> };

/** The card's own id followed by the id of every location folded into it. */
export function groupIds(result: GroupedResult): string[] {
  return [result.id, ...(result.otherLocations ?? []).map((entry) => entry.id)];
}

/** True when the card, or any location folded into it, is in `marked` (saved or applied ids). */
export function isGroupMarked(result: GroupedResult, marked: ReadonlySet<string>): boolean {
  return groupIds(result).some((id) => marked.has(id));
}
