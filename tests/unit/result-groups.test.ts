import { describe, expect, it } from 'vitest';
import { groupIds, isGroupMarked } from '@/lib/search/result-groups';

describe('grouped result cards', () => {
  const card = { id: 'a', otherLocations: [{ id: 'b' }, { id: 'c' }] };

  it('lists the card id followed by every folded location id', () => {
    expect(groupIds(card)).toEqual(['a', 'b', 'c']);
    expect(groupIds({ id: 'solo' })).toEqual(['solo']);
  });

  it('treats a card as saved when a folded location was the one saved', () => {
    expect(isGroupMarked(card, new Set(['c']))).toBe(true);
    expect(isGroupMarked(card, new Set(['a']))).toBe(true);
    expect(isGroupMarked(card, new Set(['z']))).toBe(false);
  });
});
