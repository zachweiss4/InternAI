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
- Job alerts: grouping (item 3), widening (item 2) and the cache (item 6) apply to the search page only; the alert cron turns none of them on, so alerts make no extra provider requests. The employer-name and apply-link fixes (item 1) are corrections and apply everywhere, so an alert no longer lists a posting under a job site's name. Alerts sort by newest, which item 4 does not change.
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
- Extend the aggregator host list with the hosts measured above plus dice.com and lensa.com. LinkedIn job pages count as an aggregator link. The existing rule that drops linkedin.com and indeed.com links from every source except the social-web source stays as it is (no record of why it was added, so it is not loosened here).
- When two copies of a posting merge, the merged card takes the best apply link by host rank, whichever copy is the representative.
- A result whose only link is an aggregator is ranked 8 points lower (see Ranking below) and carries `applyVia: '<site name>'`. The card shows "Apply on jobleads.com" in place of the plain apply label.
- A web or social result never uses the site name as the company. For LinkedIn titles shaped "X hiring Y in Z | LinkedIn" the employer is X. If no employer can be read, the result is dropped rather than shown under a made-up name.

**4. Old listings.** A dated listing is ranked 6 points lower at 60 days, rising to 14 at 120 days or more (see Ranking below). Undated listings are not penalised. The result carries `ageFlag: 'older'` and the card shows "Posted N months ago, may be closed". Sorting by newest is unchanged.

**3. One card per role.** After dedupe, results with the same normalised company and title (season and year kept) become one card: the best-scored copy, plus `otherLocations: [{ id, location, applyUrl }]` (up to 25, then a count). The card shows as saved or applied when any id in the group is saved or applied; Save stores the copy shown; applying through a location's link records that location's id. Existing saved rows are untouched. Location filters run before grouping, so only matching locations are listed. Grouping is an option the search route turns on; the alert cron does not.

**2. Thin searches.** A search is thin when it would show fewer than 25 cards (after dedupe and grouping), it names a field (not a bare "internship" query) and it has no company filter. Then, in this order:
- re-score the listings already fetched from company boards and SimplifyJobs against up to two related fields from a small table keyed by role intent (for example business technology: information systems, business analyst; accounting: audit, tax). This costs no requests;
- if still thin and at least 5 s remain, request page 2 of the main query from Google Jobs and JSearch, and run the related-field queries on JSearch only.
Results that match only a related field get `relevance: 'related'`, the existing "related" badge, and sort after every direct match. The response lists the fields added (`interpretation.widenedWith`) and the page says "Few direct matches. Also showing: …". Cost: at most 1 extra SerpAPI and 3 extra JSearch requests, only on thin searches.

**6. Repeat searches.** An in-memory map per server instance, 30 minutes, at most 20 entries (each holds only the listings that pass the non-personal filters, to bound memory), keyed by the provider-facing inputs (query, location, company, season, non-US flag). It stores raw provider results and diagnostics only when no source ended in error, timeout or quota (the normal "partial" state of company career sites, where some employers do not answer, does not block storing). Scoring, profile matching and grouping still run per request, so personalised ranking is unaffected. Diagnostics report `cache: 'hit' | 'miss'` and the age. A cached search still counts toward the free daily limit. Vercel may serve a repeat from a different instance, so the hit rate is measured and reported, not assumed. Google Jobs and JSearch answers are already cached for hours by the framework; the gain here is the company career-site crawl, which is not.

**Ranking.** The percent shown on the card stays as it is. Ordering uses the shown score plus the aggregator-link and age adjustments, computed on the merged card (after duplicates are combined), then newest first among equals, as today. So a penalised listing moves below unpenalised listings of the same score by exactly its adjustment, and nothing else is reordered. The adjustments only reorder; they never remove a result. (An earlier draft ordered by an uncapped score. That would have reordered every strong result by small score differences and lost newest-first among top matches, a larger change than these items call for.)

## Calls made after the design check

A fresh reviewer read this design against the code and raised seven gaps. All were technical and are settled above: ranking adjustments that reorder without changing the shown percent; the LinkedIn/Indeed drop rule stays; "thin" counts cards and skips company and generic searches; what the alert cron does and does not get; related fields re-score the existing pool first and use JSearch only for new requests; grouped cards carry an id per location; what blocks the cache from storing. One limit: the snapshot keeps production's merged output, so "best link among merged copies" (item 1) and widening (item 2) are measured live, not in the replay.

## Checks

- Each item: failing test first, unit tests, offline replay before and after (metrics table in `CLAUDE-CHANGELOG.md`), typecheck, lint, build.
- After each deploy: timed live searches from the owner's browser, compared with the baseline above. Report actual numbers, including any that got worse.

## Left to the builder

Exact host list entries, the related-field table contents, wording and placement of the three card labels within the existing theme, cache key normalisation, and the names of new helper functions.
