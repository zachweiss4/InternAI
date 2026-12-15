# Search improvements design (2026-12-15)

## Intent

Make an InternAI search more useful to a student: links that go to the employer, fewer repeats, fewer dead or old listings near the top, more results when a search comes back thin, faster repeat searches, and enough diagnostics to see why company career sites fail. The owner asked for all seven items below.

Search will still not be exhaustive. Every change is measured and the numbers are reported as they are.

## Baseline (10 live searches, about 1,350 results, 2026-12-15 23:03 UTC)

- About 170 results link to an aggregator instead of the employer (linkedin.com 57, jobleads.com 51, interninsider.me 21, vaia.com 12, bebee.com 12, ziprecruiter.com 7, jobilize.com 6, monster.com 5). Some show the company as "LinkedIn".
- "business technology" in Miami, FL returns 3 results. "accounting" Remote returns 15.
- One Amazon title appears 14 times, once per location. 22 company+title repeats in one software search.
- Older than 60 days: 87 of 246 (product management), 67 of 285 (data analytics), 33 of 147 (finance).
- "Company career sites": 39 of 86 requests failed in one search; cause unknown.
- Warm searches take 4.6 to 5.6 s; a repeat of the same search costs the same again.

## Goals

1. **Employer links first.** Prefer an employer or ATS apply link whenever any copy of a posting has one. Never show a job site's name as the employer. Rank a posting that only has an aggregator link below the same-quality posting with an employer link, and say on the card where the link goes.
2. **Widen thin searches.** When a search has fewer than 25 results, fetch one more page from Google Jobs and JSearch and search closely related fields. Related results are labeled and ranked below direct matches.
3. **One card per role.** Collapse the same company and title across locations into one card that lists the locations, each with its own apply link.
4. **Old listings.** Keep removing listings older than 180 days. Rank listings older than 60 days lower and mark them on the card.
5. **Measure first.** Capture a fresh production snapshot and add metrics for the four items above to the offline replay, before changing ranking.
6. **Repeat searches.** Reuse provider results for the same search for 30 minutes.
7. **Career-site failures.** Report which employers fail and how, then fix or switch off the ones that fail every time.

## Non-goals

- New providers, new paid services, or a database table for listings.
- Widening the location a person asked for (for example showing Orlando for a Miami search). Revisit after item 2 is measured.
- Restructuring `internships.ts` into modules.
- Changing quotas, pricing, alerts email content or the visual theme.

## Anti-goals

- A listing, employer name, location, date or salary that the source did not state.
- A related or older listing shown as if it were a direct, current match.
- Extra provider requests on searches that already have enough results.
- A slower normal search. Budget: warm median no more than 1 s above today's.

## Constraints

- All provider work stays inside the existing search deadline and source runtime (`source-runtime.ts`).
- No migration. No credentials in code, logs or reports.
- Job alerts must keep sending the same postings: grouping (item 3) and the cache (item 6) apply to the search page only, not to the alert cron.
- Saved jobs and the tracker keep working with existing rows.
- The live snapshot must be captured before search requires sign-in (cleanup Task 12), because it is taken unauthenticated from the owner's browser.

## Approaches

**A. Small steps inside the current pipeline (chosen).** Each item is a few pure functions with tests in `internships.ts`, one optional field on the result contract, and a small card change. Each ships on its own and can be reverted on its own. It fits how the code works today and needs no new infrastructure.

**B. Split the 6,200-line search file into modules first, then build.** Cleaner to work in afterwards, but it is a large behavior-neutral change with real regression risk and no benefit a student would see. Not now.

**C. Store listings in the database and search that.** Would give a real cache, true de-duplication over time and "new since yesterday". It needs migrations, a refresh job, retention rules and more hosting cost. Too large for this round; worth its own design later.

The owner handed over the how ("do all"), so A is my call.

## Design

**Order:** 5, 7, 1, 4, 3, 2, 6. Measurement and diagnostics first, ranking changes next, new requests and caching last. Three deploys: after 7; after 1, 4 and 3; after 2 and 6. Then the sign-in gate.

**5. Snapshot and metrics.** Capture about 28 queries (the current 26 plus the two thin ones) from production with title, company, location, source(s), apply host, modality, salary and posted age in days. Add to the replay report: share of top-50 results with an aggregator link, results whose company is a job site name, company+title repeats, share of top-50 older than 60 days. Record the baseline before any ranking change. The replay cannot measure item 2 (it has no provider), so item 2 is measured live.

**7. Failure detail.** `recordFailure` takes an optional target (employer name or host, never a full URL). The "Company career sites" diagnostic gains `failures: [{ target, kind, count }]`, top 10. After the first deploy, sample three searches. An employer that fails all three with a 4xx is fixed if the cause is plain (moved board, wrong tenant) or switched off in the company directory with a dated comment. Timeouts are left alone.

**1. Employer links.**
- Extend the aggregator host list with the hosts measured above plus indeed.com, dice.com and lensa.com. LinkedIn job pages count as an aggregator link.
- When two copies of a posting merge, the merged card takes the best apply link by host rank, whichever copy is the representative.
- A result whose only link is an aggregator gets the same penalty a third-party board gets today (8 points) and carries `applyVia: '<site name>'`. The card shows "Apply on jobleads.com" in place of the plain apply label.
- A web or social result never uses the site name as the company. For LinkedIn titles shaped "X hiring Y in Z | LinkedIn" the employer is X. If no employer can be read, the result is dropped rather than shown under a made-up name.

**4. Old listings.** A dated listing loses 6 points at 60 days, rising to 14 at 120 days or more. Undated listings are not penalised. The result carries `ageFlag: 'older'` and the card shows "Posted N months ago, may be closed". Sorting by newest is unchanged.

**3. One card per role.** After dedupe, results with the same normalised company and title (season and year kept) become one card: the best-scored copy, plus `otherLocations: [{ location, applyUrl }]` (up to 25, then a count). Location filters run before grouping, so only matching locations are listed. Grouping is an option the search route turns on; the alert cron does not.

**2. Thin searches.** After scoring, if fewer than 25 results and at least 5 s remain:
- request page 2 from Google Jobs and JSearch for the main query;
- run up to two related-field queries from a small table keyed by role intent (for example business technology: information systems, business analyst; accounting: audit, tax).
Results that match only a related field get `relevance: 'related'`, the existing "related" badge and the existing 6-point demotion. The response lists the fields added (`interpretation.widenedWith`) and the page says "Few direct matches. Also showing: …". Cost: at most 2 extra SerpAPI and 3 extra JSearch requests, only on thin searches.

**6. Repeat searches.** An in-memory map per server instance, 30 minutes, at most 50 entries, keyed by the provider-facing inputs (query, location, company, season, non-US flag). It stores raw provider results and diagnostics only when no source failed. Scoring, profile matching and grouping still run per request, so personalised ranking is unaffected. Diagnostics report `cache: 'hit' | 'miss'` and the age. A cached search still counts toward the free daily limit. Vercel may serve a repeat from a different instance, so the hit rate is measured and reported, not assumed.

## Checks

- Each item: failing test first, unit tests, offline replay before and after (metrics table in `CLAUDE-CHANGELOG.md`), typecheck, lint, build.
- After each deploy: timed live searches from the owner's browser, compared with the baseline above. Report actual numbers, including any that got worse.

## Left to the builder

Exact host list entries, the related-field table contents, wording and placement of the three card labels within the existing theme, cache key normalisation, and the names of new helper functions.
