/**
 * Offline search-quality evaluation.
 *
 * Replays a captured snapshot of real production results (internai.dev,
 * 2026-12-14, before this change) through the current filtering + ranking
 * code and grades both with an independent title/location rubric
 * (tests/eval/rubric.ts). Writes tests/eval/latest-report.md.
 *
 * What it measures: precision of what each query returns, how many
 * rubric-relevant listings the new code drops (regressions), and recall of
 * the filter against a pool of every listing in the snapshot.
 * What it does not measure: provider retrieval (no network calls are made),
 * descriptions (not captured, so description-only "related" matches are
 * under-counted), or freshness.
 *
 * Run: pnpm eval:search
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { __testing, type InternshipSearchResult } from '@/lib/search/internships';
import snapshot from './fixtures/production-snapshot-2026-12-14.json';
import {
  type EvalListing,
  type Label,
  locationMatches,
  presentationMetrics,
  roleLabel,
} from './rubric';

type Params = { q: string; location?: string; includeNonUs?: string };
type Row = [Params, number, number[]];

const corpus: EvalListing[] = (snapshot.corpus as unknown[][]).map((entry, index) => {
  const [title, company, location, source, host, modality, salaryMin, salaryMax] = entry as [
    string,
    string,
    string,
    string,
    string,
    EvalListing['modality'],
    number?,
    number?,
  ];
  return {
    id: `eval-${index}`,
    title,
    company,
    location,
    source,
    // A posting-detail-shaped path, so URL heuristics treat it like the real link it replaces.
    applyUrl: `https://${host}/jobs/${700000 + index}`,
    modality,
    salaryMin,
    salaryMax,
  };
});

function toResult(listing: EvalListing): InternshipSearchResult {
  return {
    id: listing.id,
    title: listing.title,
    company: listing.company,
    location: listing.location,
    applyUrl: listing.applyUrl,
    source: listing.source as InternshipSearchResult['source'],
    modality: listing.modality,
    salaryMin: listing.salaryMin,
    salaryMax: listing.salaryMax,
    description: '',
    matchScore: 50,
  } as InternshipSearchResult;
}

function overallLabel(params: Params, listing: EvalListing): Label {
  const role = roleLabel(params.q, listing);
  const place = locationMatches(listing.location, params.location, params.includeNonUs === 'true');
  if (role === 'irrelevant' || place === 'irrelevant') return 'irrelevant';
  if (role === 'ambiguous' || place === 'ambiguous') return 'ambiguous';
  return 'relevant';
}

function runNew(params: Params, listings: EvalListing[]): EvalListing[] {
  const byId = new Map(listings.map((listing) => [listing.id, listing]));
  const results = __testing.filterLikeSearch(listings.map(toResult), {
    query: params.q,
    location: params.location ?? null,
    includeNonUs: params.includeNonUs === 'true',
    sort: 'relevance',
  });
  return results.flatMap((result) => {
    const listing = byId.get(result.id);
    return listing ? [listing] : [];
  });
}

function counts(params: Params, listings: EvalListing[]) {
  let relevant = 0;
  let irrelevant = 0;
  let ambiguous = 0;
  for (const listing of listings) {
    const label = overallLabel(params, listing);
    if (label === 'relevant') relevant++;
    else if (label === 'irrelevant') irrelevant++;
    else ambiguous++;
  }
  const judged = relevant + irrelevant;
  return {
    n: listings.length,
    relevant,
    irrelevant,
    ambiguous,
    precision: judged ? relevant / judged : null,
  };
}

const pct = (value: number | null) => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);
const label = (params: Params) =>
  `${params.q}${params.location ? ` @ ${params.location}` : ''}${params.includeNonUs ? ' (worldwide)' : ''}`;

describe('presentation metrics', () => {
  it('counts aggregator links, job-site company names, repeated roles and older listings', () => {
    const base = { source: 'Greenhouse', applyUrl: 'https://x.example/jobs/1' };
    const listings: EvalListing[] = [
      {
        ...base,
        id: '1',
        title: 'Data Intern',
        company: 'Acme',
        location: 'Austin, TX',
        host: 'boards.greenhouse.io',
        ageDays: 3,
      },
      {
        ...base,
        id: '2',
        title: 'Data Intern',
        company: 'Acme',
        location: 'Seattle, WA',
        host: 'boards.greenhouse.io',
        ageDays: null,
      },
      {
        ...base,
        id: '3',
        title: 'Finance Intern',
        company: 'Globex',
        location: 'Remote',
        host: 'www.jobleads.com',
        ageDays: 10,
      },
      {
        ...base,
        id: '4',
        title: 'Marketing Intern',
        company: 'LinkedIn',
        location: 'See posting',
        host: 'careers.initech.example',
        ageDays: 59,
      },
      {
        ...base,
        id: '5',
        title: 'Design Intern',
        company: 'Initech',
        location: 'Remote',
        host: 'jobs.lever.co',
        ageDays: 90,
      },
    ];
    expect(presentationMetrics(listings)).toEqual({
      aggregatorTop50: 1,
      siteNameCompany: 1,
      roleRepeats: 1,
      olderTop50: 1,
    });
  });
});

describe('search quality evaluation (offline replay)', () => {
  it('replays the production snapshot and writes the report', () => {
    const rows = snapshot.rows as unknown as Row[];
    const lines: string[] = [];
    const summary: Array<Record<string, unknown>> = [];
    let totalProdRelevant = 0;
    let totalDroppedRelevant = 0;

    lines.push(
      '# Search quality evaluation (offline replay)',
      '',
      `Snapshot: \`tests/eval/fixtures/production-snapshot-2026-12-14.json\` — ${corpus.length} unique listings that production (commit 27d5894) returned for ${rows.length} queries on ${snapshot.capturedAt}.`,
      'Grading: independent title/location rubric in `tests/eval/rubric.ts` (heuristic, written by Claude; not human judgments). "Ambiguous" items are excluded from precision. Rubric v2 (see its header) fixed two rubric bugs found while reviewing v1 output: bare state-like codes ("DE-Berlin", "Montreal, QC, CA") were read as U.S. states, and cross-field matches (bare "data" for analytics, data science for ML, generic "hardware" for mechanical) were counted as relevant instead of ambiguous.',
      '',
      '- **Prod** = what production returned for the query.',
      '- **New (same)** = the new filter/ranking applied to exactly the listings production returned.',
      '- **Dropped good** = rubric-relevant listings production returned that the new code removes (potential regressions; listed below).',
      '- **Pool recall** = share of rubric-relevant listings in the whole 497-listing pool that the new filter keeps for that query. Production cannot be scored the same way (its candidates came from providers, not this pool).',
      '',
      '| Query | Prod n | Prod precision | Prod irrelevant | New n | New precision | New irrelevant | Dropped good | Pool relevant | New pool recall |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
    );
    const details: string[] = [];

    for (const [params, ms, ids] of rows) {
      const prodListings = ids.flatMap((index) => {
        const listing = corpus[index];
        return listing ? [listing] : [];
      });
      const prod = counts(params, prodListings);
      const kept = runNew(params, prodListings);
      const next = counts(params, kept);
      const keptIds = new Set(kept.map((listing) => listing.id));
      const droppedGood = prodListings.filter(
        (listing) => !keptIds.has(listing.id) && overallLabel(params, listing) === 'relevant',
      );
      const keptBad = kept.filter((listing) => overallLabel(params, listing) === 'irrelevant');

      const poolRelevant = corpus.filter((listing) => overallLabel(params, listing) === 'relevant');
      const poolKept = new Set(runNew(params, corpus).map((listing) => listing.id));
      const poolRecall = poolRelevant.length
        ? poolRelevant.filter((listing) => poolKept.has(listing.id)).length / poolRelevant.length
        : null;

      totalProdRelevant += prod.relevant;
      totalDroppedRelevant += droppedGood.length;
      summary.push({
        query: label(params),
        ms,
        prod,
        next,
        droppedGood: droppedGood.length,
        poolRecall,
      });

      lines.push(
        `| ${label(params)} | ${prod.n} | ${pct(prod.precision)} | ${prod.irrelevant} | ${next.n} | ${pct(next.precision)} | ${next.irrelevant} | ${droppedGood.length} | ${poolRelevant.length} | ${pct(poolRecall)} |`,
      );

      const poolMissed = poolRelevant.filter((listing) => !poolKept.has(listing.id));
      if (droppedGood.length > 0 || keptBad.length > 0 || poolMissed.length > 0) {
        details.push(`### ${label(params)}`, '');
        if (droppedGood.length > 0) {
          details.push('Dropped (rubric says relevant):');
          for (const listing of droppedGood) {
            details.push(`- ${listing.title} — ${listing.company} — ${listing.location}`);
          }
        }
        if (keptBad.length > 0) {
          details.push('Still returned (rubric says irrelevant):');
          for (const listing of keptBad.slice(0, 15)) {
            details.push(`- ${listing.title} — ${listing.company} — ${listing.location}`);
          }
          if (keptBad.length > 15) details.push(`- …and ${keptBad.length - 15} more`);
        }
        if (poolMissed.length > 0) {
          details.push(
            'Pool listings the rubric calls relevant but the filter rejects (first 12):',
          );
          for (const listing of poolMissed.slice(0, 12)) {
            details.push(`- ${listing.title} — ${listing.company} — ${listing.location}`);
          }
          if (poolMissed.length > 12) details.push(`- …and ${poolMissed.length - 12} more`);
        }
        details.push('');
      }
    }

    lines.push(
      '',
      `Across all queries production returned ${totalProdRelevant} rubric-relevant listings; the new code drops ${totalDroppedRelevant} of them (reviewed below).`,
      '',
      '## Per-query differences',
      '',
      ...details,
    );

    writeFileSync(new URL('./latest-report.md', import.meta.url), `${lines.join('\n')}\n`);
    writeFileSync(
      new URL('./latest-report.json', import.meta.url),
      `${JSON.stringify(summary, null, 2)}\n`,
    );
    expect(summary.length).toBe(rows.length);
  });
});
