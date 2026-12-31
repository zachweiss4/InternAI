// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  __testing,
  generalQueryVariants,
  type InternshipSearchResult,
  relatedFieldsFor,
  roleMatchTermsFor,
  shouldWidenSearch,
  THIN_SEARCH_CARD_TARGET,
} from '@/lib/search/internships';

describe('role search recall', () => {
  it('queries each requested field before spending the provider budget on synonyms', () => {
    const queries = generalQueryVariants('software engineering or data science').slice(0, 2);
    expect(queries).toContain('software engineering internship');
    expect(queries).toContain('data science internship');
  });
  it('recognizes hyphenated and plural job titles', () => {
    expect(roleMatchTermsFor('front-end developer internships')).toContain('software engineer');
    expect(roleMatchTermsFor('data-science internships')).toContain('data scientist');
    expect(roleMatchTermsFor('software engineers')).toContain('software developer');
  });
  it('does not interpret embedded fragments as another career', () => {
    expect(roleMatchTermsFor('Sweden internships')).not.toContain('software engineer');
    expect(roleMatchTermsFor('taxidermy internships')).not.toContain('financial analyst');
  });
  it('preserves both requested fields instead of using only the first intent', () => {
    const terms = roleMatchTermsFor('software engineering or data science internships');
    expect(terms).toContain('software developer');
    expect(terms).toContain('data scientist');
  });
  it('recognizes short role abbreviations', () => {
    expect(roleMatchTermsFor('ML internship')).toContain('machine learning');
    expect(roleMatchTermsFor('AI internship')).toContain('artificial intelligence');
    expect(roleMatchTermsFor('BI internship')).toContain('business intelligence');
  });
  it('does not turn generic internship searches into role constraints', () => {
    expect(roleMatchTermsFor('internship')).toEqual([]);
  });
});

describe('widening thin searches', () => {
  it('names closely related fields, never more than two', () => {
    expect(relatedFieldsFor('business technology')).toContain('information systems');
    expect(relatedFieldsFor('accounting')).toContain('finance');
    expect(relatedFieldsFor('underwater basket weaving')).toEqual([]);
    for (const query of ['business technology', 'accounting', 'finance', 'data analytics', 'swe']) {
      expect(relatedFieldsFor(query).length).toBeLessThanOrEqual(2);
    }
  });

  it('never suggests a field the search already covers', () => {
    expect(relatedFieldsFor('accounting or finance')).not.toContain('finance');
    expect(relatedFieldsFor('accounting or finance')).not.toContain('accounting');
  });

  it('treats information systems as its own field', () => {
    expect(roleMatchTermsFor('information systems internship')).toContain('information technology');
    expect(roleMatchTermsFor('MIS internship')).toContain('information systems');
  });

  it('widens only thin field searches without a company', () => {
    expect(THIN_SEARCH_CARD_TARGET).toBe(25);
    expect(shouldWidenSearch({ cardCount: 3, query: 'accounting' })).toBe(true);
    expect(shouldWidenSearch({ cardCount: 25, query: 'accounting' })).toBe(false);
    expect(shouldWidenSearch({ cardCount: 3, query: 'accounting', company: 'Stripe' })).toBe(false);
    expect(shouldWidenSearch({ cardCount: 3, query: 'internship' })).toBe(false);
  });

  const posting = (id: string, title: string): InternshipSearchResult => ({
    id,
    title,
    company: `Company ${id}`,
    location: 'Miami, FL',
    applyUrl: `https://boards.greenhouse.io/company${id}/jobs/${id}`,
    postedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    source: 'Greenhouse',
  });
  const pool = [
    posting('1', 'Finance Intern'),
    posting('2', 'Accounting Intern'),
    posting('3', 'Corporate Finance Intern'),
    posting('4', 'Accounting Intern, Summer 2027'),
    posting('5', 'Treasury Intern'),
    posting('6', 'Mechanical Engineering Intern'),
  ];

  it('adds related-field listings from the fetched pool after every direct match', () => {
    const widened = __testing.filterLikeSearch(pool, { query: 'accounting', widen: true });
    expect(
      widened
        .map((result) => result.id)
        .slice(0, 2)
        .sort(),
    ).toEqual(['2', '4']);
    expect(
      widened
        .map((result) => result.id)
        .slice(2)
        .sort(),
    ).toEqual(['1', '3', '5']);
    expect(widened.slice(0, 2).every((result) => result.relevance === 'title')).toBe(true);
    expect(widened.slice(2).every((result) => result.relevance === 'related')).toBe(true);
    expect(widened.slice(2).every((result) => result.relatedField === 'finance')).toBe(true);
    // A related-field listing never reads as a strong match.
    expect(Math.max(...widened.slice(2).map((result) => result.matchScore))).toBeLessThanOrEqual(
      55,
    );
  });

  it('leaves a thin search alone when widening is off', () => {
    const plain = __testing.filterLikeSearch(pool, { query: 'accounting' });
    expect(plain.map((result) => result.id).sort()).toEqual(['2', '4']);
  });

  it('does not widen a company search', () => {
    const scoped = __testing.filterLikeSearch(pool, {
      query: 'accounting',
      company: 'Company 2',
      widen: true,
    });
    expect(scoped.map((result) => result.id)).toEqual(['2']);
  });
});
