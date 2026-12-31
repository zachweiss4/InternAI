// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  appliedKeys,
  appliedTarget,
  groupIds,
  isGroupApplied,
  isGroupMarked,
  sortForDisplay,
} from '@/lib/search/result-groups';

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

describe('display order', () => {
  const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  const jobSiteLink = { id: 'a', matchScore: 100, rankScore: 92, postedAt: day(9) };
  const employerLink = { id: 'b', matchScore: 95, rankScore: 95, postedAt: day(5) };
  const relatedField = {
    id: 'r',
    matchScore: 55,
    rankScore: 55,
    postedAt: day(1),
    relatedField: 'finance',
  };
  const ids = (results: Array<{ id: string }>) => results.map((result) => result.id);

  it('orders "most relevant" by the server ranking, not the shown percent', () => {
    expect(ids(sortForDisplay([jobSiteLink, relatedField, employerLink], 'relevance'))).toEqual([
      'b',
      'a',
      'r',
    ]);
  });

  it('keeps related-field listings after direct matches when sorting by newest', () => {
    expect(ids(sortForDisplay([jobSiteLink, relatedField, employerLink], 'newest'))).toEqual([
      'b',
      'a',
      'r',
    ]);
  });

  it('falls back to the shown percent when a result has no ranking key', () => {
    const plain = [
      { id: 'low', matchScore: 40, postedAt: null },
      { id: 'high', matchScore: 80, postedAt: null },
    ];
    expect(ids(sortForDisplay(plain, 'relevance'))).toEqual(['high', 'low']);
  });
});

describe('which listing "Mark as Applied" records on a grouped card', () => {
  const card = {
    id: 'a',
    applyUrl: 'https://acme.example/jobs/seattle',
    otherLocations: [
      { id: 'b', location: 'Austin, TX', applyUrl: 'https://acme.example/jobs/austin' },
    ],
  };

  it('records the other location whose link was opened last', () => {
    expect(appliedTarget(card, 'b')).toEqual({
      id: 'b',
      applyUrl: 'https://acme.example/jobs/austin',
    });
  });

  it("records the card's own listing when its apply link was opened last, or nothing was", () => {
    expect(appliedTarget(card, 'a')).toEqual({ id: 'a', applyUrl: card.applyUrl });
    expect(appliedTarget(card, null)).toEqual({ id: 'a', applyUrl: card.applyUrl });
    expect(appliedTarget(card, 'not-on-this-card')).toEqual({ id: 'a', applyUrl: card.applyUrl });
  });
});

describe('jobs already applied to', () => {
  const card = {
    id: 'simplifyjobs:1',
    applyUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Austin/Intern_R1?source=x',
    otherLocations: [{ id: 'simplifyjobs:2', applyUrl: 'https://jobs.lever.co/acme/abc' }],
  };

  it('recognises the same posting found through another source', () => {
    const applied = new Set(
      appliedKeys({
        jobId: 'google-jobs:99',
        applyUrl: 'https://acme.wd5.myworkdayjobs.com/careers/job/Austin/Intern_R1',
      }),
    );
    expect(isGroupApplied(card, applied)).toBe(true);
    expect(isGroupApplied({ ...card, applyUrl: 'https://acme.example/2' }, applied)).toBe(false);
  });

  it('recognises the id, and a posting folded into the card as another location', () => {
    expect(isGroupApplied(card, new Set(['simplifyjobs:1']))).toBe(true);
    const lever = appliedKeys({ jobId: 'x', applyUrl: 'https://jobs.lever.co/acme/abc/' });
    expect(isGroupApplied(card, new Set(lever))).toBe(true);
    expect(isGroupApplied(card, new Set())).toBe(false);
  });
});
