import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { generalQueryVariants, roleMatchTermsFor } from '@/lib/search/internships';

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
