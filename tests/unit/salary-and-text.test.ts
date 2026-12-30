// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatSalary, parseSalaryText } from '@/lib/search/salary';
import { containsTerm, correctRoleSpelling } from '@/lib/search/text-match';

describe('salary parsing', () => {
  it('reads explicit pay with its period', () => {
    expect(parseSalaryText('$25–$30 an hour')).toEqual({
      salaryMin: 25,
      salaryMax: 30,
      salaryPeriod: 'hour',
    });
    expect(parseSalaryText('$80,000 - $100,000 a year')).toEqual({
      salaryMin: 80000,
      salaryMax: 100000,
      salaryPeriod: 'year',
    });
    expect(parseSalaryText('Pay: $6k/month')).toEqual({
      salaryMin: 6000,
      salaryMax: 6000,
      salaryPeriod: 'month',
    });
  });

  it('never invents pay from years, 401k, hours or requisition numbers', () => {
    expect(parseSalaryText('Summer 2027 internship, 40 hours/week, 401k match, req 12345')).toEqual(
      {},
    );
    expect(parseSalaryText('$1,500')).toEqual({});
  });

  it('labels the period when formatting', () => {
    expect(formatSalary(25, 30, 'hour')).toBe('$25-$30/hr');
    expect(formatSalary(80000, 100000, 'year')).toBe('$80k-$100k/yr');
    expect(formatSalary(6000, 6000, 'month')).toBe('$6k/mo');
  });
});

describe('term matching', () => {
  it('matches whole words and separator variants only', () => {
    expect(containsTerm('Sweden', 'swe')).toBe(false);
    expect(containsTerm('SWE Intern', 'swe')).toBe(true);
    expect(containsTerm('Front-End Engineer', 'front end')).toBe(true);
    expect(containsTerm('Staffing coordinator', 'staff')).toBe(false);
    expect(containsTerm('Metadata engineer', 'meta')).toBe(false);
    expect(containsTerm('Data Analysts', 'data analyst')).toBe(true);
    expect(containsTerm('C++ developer', 'c++')).toBe(true);
  });

  it('corrects conservatively', () => {
    expect(correctRoleSpelling('softwear enginer')?.corrected).toBe('software engineer');
    expect(correctRoleSpelling('Sweden')).toBeNull();
    expect(correctRoleSpelling('engineers')).toBeNull();
  });
});
