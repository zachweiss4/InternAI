export type SalaryPeriod = 'hour' | 'week' | 'month' | 'year';

export interface ParsedSalary {
  salaryMin?: number;
  salaryMax?: number;
  salaryPeriod?: SalaryPeriod;
}

const PERIOD_PATTERNS: Array<[SalaryPeriod, RegExp]> = [
  ['hour', /^\s*\+?\s*(?:\/|per|an|a|each)?\s*(?:hour|hr|hourly)\b/i],
  ['week', /^\s*\+?\s*(?:\/|per|a|each)?\s*(?:week|wk|weekly)\b/i],
  ['month', /^\s*\+?\s*(?:\/|per|a|each)?\s*(?:month|mo|monthly)\b/i],
  ['year', /^\s*\+?\s*(?:\/|per|a|each)?\s*(?:year|yr|annum|annual|annually|yearly)\b/i],
];

function amountFrom(raw: string, k: string | undefined): number {
  const value = Number(raw.replace(/,/g, ''));
  return k ? value * 1000 : value;
}

function periodAfter(text: string): SalaryPeriod | undefined {
  for (const [period, pattern] of PERIOD_PATTERNS) {
    if (pattern.test(text)) return period;
  }
  return undefined;
}

/** Plausibility check so a stray "$5" or "$2,000,000" is not shown as pay. */
function plausible(amount: number, period: SalaryPeriod | undefined): boolean {
  switch (period) {
    case 'hour':
      return amount >= 7 && amount <= 300;
    case 'week':
      return amount >= 200 && amount <= 10_000;
    case 'month':
      return amount >= 800 && amount <= 40_000;
    case 'year':
      return amount >= 15_000 && amount <= 500_000;
    default:
      return amount >= 7 && amount <= 500_000;
  }
}

function inferPeriod(amount: number): SalaryPeriod | undefined {
  if (amount >= 7 && amount <= 300) return 'hour';
  if (amount >= 15_000) return 'year';
  return undefined;
}

/**
 * Parse an explicit pay statement such as "$25–$30 an hour",
 * "$80,000 - $100,000 a year" or "$6k/month".  Requires a "$" so years,
 * "401k", "40 hours/week" and requisition numbers are never read as pay.
 * Returns {} when no explicit, plausible amount is found.
 */
export function parseSalaryText(text?: string | null): ParsedSalary {
  if (!text) return {};
  const pattern =
    /\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?\b(?:\s*(?:-|–|—|to)\s*\$?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?\b)?/gi;
  for (const match of text.matchAll(pattern)) {
    const low = amountFrom(match[1] ?? '', match[2]);
    const high = match[3] ? amountFrom(match[3], match[4] ?? match[2]) : undefined;
    const tail = text.slice(
      (match.index ?? 0) + match[0].length,
      (match.index ?? 0) + match[0].length + 24,
    );
    const period = periodAfter(tail) ?? inferPeriod(high ?? low);
    if (!period) continue;
    if (!plausible(low, period) || (high !== undefined && !plausible(high, period))) continue;
    if (high !== undefined && high < low) continue;
    return { salaryMin: low, salaryMax: high ?? low, salaryPeriod: period };
  }
  return {};
}

export function normalizeProviderPeriod(value?: string | null): SalaryPeriod | undefined {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (!normalized) return undefined;
  if (/^(hour|hourly|hr)$/.test(normalized)) return 'hour';
  if (/^(week|weekly)$/.test(normalized)) return 'week';
  if (/^(month|monthly)$/.test(normalized)) return 'month';
  if (/^(year|yearly|annual|annually|annum)$/.test(normalized)) return 'year';
  return undefined;
}

export function formatSalary(
  min?: number,
  max?: number,
  period?: SalaryPeriod | null,
): string | null {
  if (!min && !max) return null;
  const suffix =
    period === 'hour'
      ? '/hr'
      : period === 'week'
        ? '/wk'
        : period === 'month'
          ? '/mo'
          : period === 'year'
            ? '/yr'
            : '';
  const fmt = (n: number) => {
    if (period === 'hour') return `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
    return n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k` : `$${n}`;
  };
  if (min && max && min !== max) return `${fmt(min)}-${fmt(max)}${suffix}`;
  if (min) return `${fmt(min)}${max ? '' : '+'}${suffix}`;
  return max ? `Up to ${fmt(max)}${suffix}` : null;
}
