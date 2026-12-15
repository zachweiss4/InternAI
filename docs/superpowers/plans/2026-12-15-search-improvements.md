# Search Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the seven search improvements in the spec (employer links, thin-search widening, one card per role, old-listing demotion, fresh measurement, repeat-search cache, career-site failure detail), each measured before and after.

**Architecture:** Small pure functions with tests inside the existing pipeline (`src/lib/search/internships.ts`, `source-runtime.ts`), optional fields on the result contract, small card changes. Page-only behavior (grouping, widening, cache) is switched on by options the search route passes and the alert cron does not. Three production deploys at checkpoints.

**Tech Stack:** Next.js 16 app router, TypeScript 5.9, zod, vitest 3, biome 2.3, pnpm 11, Node 22.

**Spec:** `docs/superpowers/specs/2026-12-15-search-improvements-design.md`

## Global Constraints

- Never show a listing, employer name, location, date or salary the source did not state.
- No migration, no new provider, no new paid service, no credentials in code, logs or reports.
- All provider work stays inside the existing search deadline and source runtime.
- The alert cron (`src/app/api/cron/job-alerts/route.ts`) must not get grouping, widening or the cache: it never passes `groupLocations`, `widen` or `useCache`.
- **Standard check** after every task: `rm -rf .next/types && SKIP_ENV_VALIDATION=1 npx tsc --noEmit && SKIP_ENV_VALIDATION=1 npx vitest run && pnpm lint && pnpm eval:search && SKIP_ENV_VALIDATION=1 npx next build`.
- **Replay gate** (from Task 1 on): after each task, compare `tests/eval/latest-report.md` with the previous commit. Overall precision may not fall by more than 1 point and total "dropped good" may not rise, unless a `Ruling:` line in the ledger explains why. Commit the changed report with the task.
- Commits end with the two attribution trailer lines used on this branch. Work on branch `claude/cleanup-and-search`. Push to `main` only at Checkpoints 1, 2 and 3 (a push deploys to production); check `git fetch origin main` for newer commits first.
- Live checks run unauthenticated from the owner's browser in a new tab that is closed afterwards; report actual numbers, including any that got worse.
- Warm median search time must stay within 1 s of the 4.6 to 5.6 s baseline.

## Review Focus

1. A role saved before grouping whose copy is now folded into another location's card: the card must still show as saved. (Task 7 test.)
2. A Miami search for a role that also exists in Seattle and Austin: the card lists only locations that match the filter. (Task 6 test.)
3. A listing with no posted date: it is neither marked older nor ranked lower. (Task 5 test.)
4. Two people with different profiles running the same search within 30 minutes: each gets their own ranking and fit reasons, not the first person's. (Task 9 test.)
5. A company-filtered or bare "internship" search with few results, and every alert-cron search: no widening requests are made. (Task 8 test.)

---

### Task 1: Fresh snapshot and presentation metrics

**Files:**
- Create: `tests/eval/fixtures/production-snapshot-2026-12-15.json`; delete `production-snapshot-2026-12-14.json`
- Modify: `tests/eval/search-eval.eval.ts`, `tests/eval/rubric.ts`, `CLAUDE-CHANGELOG.md` (replace the "how the snapshot was captured" section)

**Interfaces:**
- Produces: fixture `{ capturedAt, commit, fields, rows: [params, ms, ids][], corpus: [title, company, location, source, host, modality, salaryMin|null, salaryMax|null, ageDays|null, sources][] }` where `sources` is the result's `sources` joined with `+` (or the single source).
- Produces: `presentationMetrics(listings: EvalListing[]): { aggregatorTop50: number; siteNameCompany: number; roleRepeats: number; olderTop50: number }` in `tests/eval/rubric.ts`, using its own host and site-name lists (the rubric stays independent of production code). `EvalListing` gains `ageDays?: number | null` and `host: string`.

- [ ] **Step 1:** Capture from production (commit `574d1ef`) in the owner's browser: the 26 existing queries plus `{q:'business technology', location:'Miami, FL'}` and `{q:'accounting', location:'Remote'}`; keep the first 120 results per query; `ageDays = floor((now - postedAt)/86400000)` or null. Transfer in chunks with a hash check on both ends, as the changelog describes. Record per-query result counts and durations.
- [ ] **Step 2:** Point the eval at the new fixture; `toResult` sets `postedAt` from `ageDays` relative to `capturedAt`; the test calls `vi.setSystemTime(new Date(snapshot.capturedAt))` so the report does not drift with the calendar. Add rubric entries for the two new queries.
- [ ] **Step 3: Write the failing test** (same eval file): `presentationMetrics` on five hand-made listings (one `jobleads.com` host, one company `"LinkedIn"`, two with the same company and title, one `ageDays: 90`) returns `{ aggregatorTop50: 1, siteNameCompany: 1, roleRepeats: 1, olderTop50: 1 }`. Run `pnpm eval:search`; expected: FAIL, function missing.
- [ ] **Step 4:** Implement it; add a "Presentation metrics" table to the report with one row per query for Prod and New, plus totals.
- [ ] **Step 5:** `pnpm eval:search` passes. Record the baseline totals in the changelog. Standard check (the replay gate starts from this report).
- [ ] **Step 6:** Commit: `Refresh search snapshot and add presentation metrics`.

### Task 2: Failure detail for sources

**Files:**
- Modify: `src/lib/search/source-runtime.ts`, `src/lib/contracts/search.ts`, `src/lib/search/internships.ts` (the three direct `recordFailure` callers)
- Test: `tests/unit/search-reliability.test.ts`

**Interfaces:**
- Produces: `recordFailure(kind: FailureKind, target?: string): void`; `SourceDiagnostic.failures?: Array<{ target: string; kind: FailureKind; count: number }>` (present only when a request failed; at most 10, highest count first); `SourceDiagnosticSchema` gains the same optional field. The tracked fetch helpers pass the request URL's hostname (no `www.`); a target is never a full URL.

- [ ] **Step 1: Write the failing test:** inside `runSource('Company career sites', …)`, three failed requests to `https://a.example/x?token=1` (two timeouts) and `https://b.example/y` (one error) produce `failures` equal to `[{ target: 'a.example', kind: 'timeout', count: 2 }, { target: 'b.example', kind: 'error', count: 1 }]`, and a source with no failures has no `failures` key.
- [ ] **Step 2:** Run it; expected: FAIL (`failures` undefined).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Test passes; standard check (replay report unchanged).
- [ ] **Step 5:** Commit: `Report which hosts fail inside a search source`.

### Checkpoint 1: deploy Tasks 1–2, sample failures

- [ ] Push to `main`; wait for CI and Vercel success.
- [ ] Run three different searches; record the `failures` list of "Company career sites" and "Company site pages" from each, and search times.

### Task 3: Fix or switch off employers that always fail

**Files:**
- Modify: `src/lib/search/company-directory.ts` (and the fetcher in `internships.ts` only if a cause is a code bug)

- [ ] **Step 1:** From Checkpoint 1, list hosts that failed in all three samples with `error` (4xx). For each, find the cause with one request from the owner's browser or the provider's public docs.
- [ ] **Step 2:** Plain cause (moved board, wrong tenant or site id): fix the entry and add a unit test for the corrected URL builder if code changed. No plain cause: mark the entry disabled with a comment `// disabled 2026-12-15: <status> on every request` so it is skipped. Hosts that only time out are left alone.
- [ ] **Step 3:** Standard check. Commit: `Fix or disable career-site entries that fail every search` (body lists each host and what was done). If nothing qualifies, record that in the ledger and skip the commit.

### Task 4: Employer links and employer names

**Files:**
- Modify: `src/lib/search/internships.ts`, `src/lib/contracts/search.ts`
- Test: `tests/unit/listing-validation.test.ts`, `tests/unit/search-quality.test.ts`

**Interfaces:**
- Produces: `applyLinkRank(url: string): 0 | 1 | 2 | 3` (0 employer/ATS, 1 other, 2 third-party board or aggregator, 3 disabled host), extracted from `preferredApplyUrl`.
- Produces: `InternshipSearchResult.applyVia?: string` (aggregator host without `www.`, set only when the final link has rank 2); `InternshipResultSchema.applyVia: z.string().optional()`.
- Produces: `employerFromListingTitle(title: string): string | null` and `isJobSiteName(name: string): boolean`, both exported for tests.
- `AGGREGATOR_HOSTS` gains `linkedin.com`, `jobleads.com`, `interninsider.me`, `vaia.com`, `bebee.com`, `jobilize.com`, `dice.com`, `lensa.com`. `TEMPORARILY_DISABLED_RESULT_HOSTS` is unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `employerFromListingTitle('Acme Robotics hiring Software Engineer Intern in Austin, TX | LinkedIn')` is `'Acme Robotics'`; `'Software Engineer Intern | LinkedIn'` gives `null`.
  - `isJobSiteName('LinkedIn')`, `('linkedin.com')`, `('Indeed')` are true; `('Linde')` is false.
  - A social-web organic result titled `'Software Engineer Intern | LinkedIn'` with source `'LinkedIn'` maps to `null` (dropped); the "hiring" form maps with `company: 'Acme Robotics'`.
  - `__testing.dedupe` of two copies of one posting (same company, title, location), one Google Jobs copy linking to `jobleads.com` and one Greenhouse copy, returns one result whose `applyUrl` is the Greenhouse link and that has no `applyVia`; a lone `jobleads.com` copy comes back with `applyVia: 'jobleads.com'`.
- [ ] **Step 2:** Run; expected: FAIL (functions missing, `applyVia` undefined).
- [ ] **Step 3:** Implement: `mergeDuplicate` keeps the lower-rank link of the two copies; `dedupe` sets or clears `applyVia` on its output; web and social mappers use `employerFromListingTitle`, never a job-site name, and return `null` when no employer can be read and no company filter supplied one.
- [ ] **Step 4:** Tests pass; standard check and replay gate (expect `siteNameCompany` to fall to 0 for New).
- [ ] **Step 5:** Commit: `Prefer employer apply links and stop showing job sites as employers`.

### Task 5: Rank value, aggregator and age adjustments

**Files:**
- Modify: `src/lib/search/internships.ts`, `src/lib/contracts/search.ts`
- Test: `tests/unit/search-quality.test.ts`

**Interfaces:**
- Produces: `ScoredInternshipSearchResult.rankScore: number` (uncapped pre-clamp score; `matchScore` stays the clamped 0–100 value shown on the card). `rankScore` is removed from results before `searchInternshipsDetailed` returns.
- Produces: `rankAdjustment(result: { applyVia?: string; postedAt: string | null }, now: number): number`: −8 when `applyVia` is set; age: 0 below 60 days, −6 at 60, linear to −14 at 120 and beyond; undated: 0. Exported for tests. Constants `OLDER_LISTING_DAYS = 60`, `OLDEST_PENALTY_DAYS = 120`.
- Produces: `InternshipSearchResult.ageFlag?: 'older'` (dated and at least 60 days old); schema field `ageFlag: z.enum(['older']).optional()`.
- `sortResults(…, 'relevance')` orders by `rankScore + rankAdjustment`, then date. Adjustments are applied after `dedupe` (on merged cards) and never remove a result. `'newest'` is unchanged.

- [ ] **Step 1: Write the failing tests:**
  - `rankAdjustment` values: undated 0; 59 days 0; 60 days −6; 90 days −10; 120 and 400 days −14; with `applyVia` and 10 days −8; with `applyVia` and 120 days −22.
  - Via `__testing.filterLikeSearch`: three otherwise identical strong listings from different companies (fresh employer link; fresh `jobleads.com` link; 100-day-old employer link) come back in that order, all three present, the third with `ageFlag: 'older'`, the first without; an undated copy has no `ageFlag` and is not below the 100-day-old one.
  - No returned result has a `rankScore` key.
- [ ] **Step 2:** Run; expected: FAIL.
- [ ] **Step 3:** Implement (split `scoreResult` into an uncapped value and the clamp).
- [ ] **Step 4:** Tests pass; standard check and replay gate (`aggregatorTop50` and `olderTop50` should fall; if top-10 precision falls on any query, reduce the adjustments to tie-breakers among equal `matchScore` and ledger a ruling).
- [ ] **Step 5:** Commit: `Rank aggregator-only and older listings lower`.

### Task 6: One card per role

**Files:**
- Modify: `src/lib/search/internships.ts`, `src/lib/contracts/search.ts`, `src/app/api/search/route.ts`
- Test: `tests/unit/search-quality.test.ts`

**Interfaces:**
- Produces: `SearchOptions.groupLocations?: boolean` (route passes `true`; default off).
- Produces: `InternshipSearchResult.otherLocations?: Array<{ id: string; location: string; applyUrl: string }>` (at most 25) and `otherLocationCount?: number` (total folded copies, set when any were folded); matching optional schema fields.
- Produces: `groupByRole(results: ScoredInternshipSearchResult[]): ScoredInternshipSearchResult[]`, exposed as `__testing.groupByRole`. Key: company normalised as in `postingIdentityKey` plus normalised title (season and year tokens kept). Runs after sorting; the first (best-ranked) copy is the card and keeps its position; folded copies keep rank order.

- [ ] **Step 1: Write the failing tests:**
  - Four listings: Amazon "Software Engineering Intern" in Seattle, Austin and New York, plus Amazon "Software Engineering Intern, Fall 2027" in Seattle. Grouping returns 2 cards; the first has `otherLocationCount: 2` and `otherLocations` holding the other two ids, locations and links; the Fall card has no `otherLocations`.
  - 30 copies of one role produce `otherLocations.length === 25` and `otherLocationCount: 29`.
  - Review Focus 2: `filterLikeSearch` with `location: 'Seattle, WA'` and `groupLocations: true` on the first three listings returns one card with no `otherLocations`.
  - Without `groupLocations`, `filterLikeSearch` returns all copies as before.
- [ ] **Step 2:** Run; expected: FAIL.
- [ ] **Step 3:** Implement; the limit (`effective.limit`) applies to cards after grouping.
- [ ] **Step 4:** Tests pass; `tests/unit/job-alerts-cron.test.ts` passes untouched; standard check and replay gate (the eval turns `groupLocations` on; `roleRepeats` for New should be 0).
- [ ] **Step 5:** Commit: `Collapse one role across locations into a single card`.

### Task 7: Card labels and grouped locations

**Files:**
- Create: `src/lib/search/result-groups.ts` (client-safe, no server imports)
- Modify: `src/app/(custom)/search/search-island.tsx`
- Test: `tests/unit/result-groups.test.ts`

**Interfaces:**
- Produces: `groupIds(result: { id: string; otherLocations?: Array<{ id: string }> }): string[]` and `isGroupMarked(result, marked: ReadonlySet<string>): boolean`.

- [ ] **Step 1: Write the failing test** (Review Focus 1): for a card `{ id: 'a', otherLocations: [{ id: 'b' }, { id: 'c' }] }`, `isGroupMarked(card, new Set(['c']))` is true, `new Set(['z'])` is false, and `groupIds` is `['a','b','c']`.
- [ ] **Step 2:** Run; expected: FAIL (module missing). Implement; test passes.
- [ ] **Step 3:** Card changes, using the existing theme classes and components only:
  - saved and applied states use `isGroupMarked`;
  - `applyVia`: the apply control reads `Apply on <applyVia>`;
  - `ageFlag === 'older'`: the posted-age text gains `, may be closed`;
  - `otherLocationCount`: the location line reads `<location> + N more locations` with a disclosure listing each `otherLocations` entry as a link to its own `applyUrl`; applying through one records that entry's `id`. When the count exceeds the list, the last line reads `and N more`.
- [ ] **Step 4:** Standard check. Look at the page in a local production build with a stubbed `/api/search` response covering all three labels (screenshot kept out of the repo).
- [ ] **Step 5:** Commit: `Show apply site, older listings and grouped locations on result cards`.

### Checkpoint 2: deploy Tasks 3–7, measure

- [ ] Push to `main`; wait for CI and Vercel.
- [ ] Re-run the 10 baseline searches. Record for each: time, card count, aggregator links, job-site company names (expect 0), repeated company+title cards (expect 0), share older than 60 days in the first 50. Add the table to `CLAUDE-CHANGELOG.md`.

### Task 8: Widen thin searches

**Files:**
- Modify: `src/lib/search/internships.ts`, `src/lib/contracts/search.ts`, `src/app/api/search/route.ts`, `src/app/(custom)/search/search-island.tsx`
- Test: `tests/unit/role-recall.test.ts`, `tests/unit/search-reliability.test.ts`

**Interfaces:**
- Produces: `THIN_SEARCH_CARD_TARGET = 25`; `relatedFieldsFor(query: string): string[]` (at most 2, from a `RELATED_FIELDS` table keyed by role intent; `[]` when the query has no entry); `shouldWidenSearch(input: { cardCount: number; query: string; company?: string | null }): boolean` (false with a company, for a generic internship query, or at 25 cards or more). All exported for tests.
- Produces: `SearchOptions.widen?: boolean` (route passes `true`); `QueryInterpretation.widenedWith?: string[]` and the matching schema field.
- `searchGoogleJobs` and `searchJSearch` gain an optional page argument. Before coding, read each provider's current pagination documentation; if a provider needs a token from page 1 and none is returned, page 2 is skipped for it.
- Widened-only results carry `relevance: 'related'` and sort after every direct match.

- [ ] **Step 1: Write the failing tests:**
  - `relatedFieldsFor('business technology')` contains `'information systems'`; `relatedFieldsFor('accounting')` contains `'audit'`; `relatedFieldsFor('underwater basket weaving')` is `[]`; no list is longer than 2.
  - `shouldWidenSearch`: `{ cardCount: 3, query: 'accounting' }` true; `cardCount: 25` false; with `company: 'Stripe'` false; `query: 'internship'` false.
  - Pool re-score: `filterLikeSearch` on a pool with 2 accounting interns and 3 audit interns, `{ query: 'accounting', widen: true }`, returns 5 with the audit ones last and `relevance: 'related'`; without `widen` returns 2.
  - Review Focus 5 (stubbed `fetch`): a thin search with `widen` unset makes the same number of provider requests as today; with `company` set and `widen: true`, also the same.
- [ ] **Step 2:** Run; expected: FAIL.
- [ ] **Step 3:** Implement in the order the spec gives: re-score the fetched pool against related fields; if still thin and `remainingRunTime() > 5000`, page 2 of the main query on Google Jobs and JSearch plus the related queries on JSearch only (at most 1 extra SerpAPI and 3 extra JSearch requests), each under `runSource` so diagnostics show them. Set `interpretation.widenedWith`.
- [ ] **Step 4:** Page: when `widenedWith` is non-empty show `Few direct matches. Also showing: <fields>.` above the results.
- [ ] **Step 5:** Tests pass; standard check and replay gate.
- [ ] **Step 6:** Commit: `Widen thin searches with related fields and a second provider page`.

### Task 9: Repeat-search cache

**Files:**
- Create: `src/lib/search/result-cache.ts`
- Modify: `src/lib/search/internships.ts`, `src/lib/contracts/search.ts`, `src/app/api/search/route.ts`
- Test: `tests/unit/result-cache.test.ts`, `tests/unit/search-reliability.test.ts`

**Interfaces:**
- Produces: `createTtlCache<V>(options: { ttlMs: number; maxEntries: number; now?: () => number }): { get(key: string): { value: V; ageMs: number } | undefined; set(key: string, value: V): void; size(): number }` (oldest entry evicted at the limit; expired entries are not returned).
- Produces: `SEARCH_CACHE_TTL_MS = 30 * 60_000`, `SEARCH_CACHE_MAX_ENTRIES = 20`; `searchCacheKey(effective: SearchOptions): string` over normalised query, location, company, season, `includeNonUs` and `widen` only (never profile, sort or limit).
- Produces: `SearchRunOptions.useCache?: boolean` (route passes `true`); `SearchDiagnostics.cache?: { status: 'hit' | 'miss'; ageMs?: number }` and schema field.
- Stored value: the raw provider results that pass the non-personal filters (location policy, company, role relevance, actionable, not stale) plus the source diagnostics. Stored only when no source ended in `error`, `timeout` or `quota`. A hit skips provider calls; scoring with the caller's profile, dedupe, ranking and grouping run as usual.

- [ ] **Step 1: Write the failing tests:**
  - `createTtlCache` with a fake clock: hit before 30 minutes with the right `ageMs`, miss after; the 21st key evicts the first.
  - `searchCacheKey` is equal for `' Data  Analytics '`/`'data analytics'` and differs by location and by `includeNonUs`; it is identical for two different profiles.
  - With stubbed `fetch`: two identical searches with `useCache: true` make provider requests once; the second reports `cache.status === 'hit'`. A first search in which a source timed out is not stored.
  - Review Focus 4: same query, two profiles (one with skill `python` matching listing A, one with `excel` matching listing B), second call is a cache hit, and each response ranks its own match first and carries its own `fitReasons`.
  - Without `useCache`, two searches fetch twice.
- [ ] **Step 2:** Run; expected: FAIL.
- [ ] **Step 3:** Implement. Quota code in the route is not touched (a cached search still counts).
- [ ] **Step 4:** Tests pass; standard check and replay gate (unchanged report expected).
- [ ] **Step 5:** Commit: `Reuse provider results for repeat searches for 30 minutes`.

### Checkpoint 3: deploy Tasks 8–9, measure

- [ ] Push to `main`; wait for CI and Vercel.
- [ ] Thin searches ("business technology" in Miami, FL; "accounting" Remote): card counts before and after, `widenedWith`, extra requests in diagnostics, time.
- [ ] Repeat one search three times within a minute: times and `cache.status` for each. Then the 10 baseline searches for time only.

### Task 10: Report and handoff

- [ ] Update `CLAUDE-CHANGELOG.md` (what changed per task, baseline and after tables from the three checkpoints, anything that got worse, rollback line) and `CLAUDE-REVIEW-SUMMARY.md`; regenerate the patch and ZIP in the project files.
- [ ] Commit: `Document search improvements and measurements`. Then return to cleanup plan Task 12 (search requires sign-in).
