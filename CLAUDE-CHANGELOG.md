# CLAUDE-CHANGELOG — InternAI search quality & reliability

Maintained by Claude (Opus 5.5) during the search-improvement task requested by the owner on 2026-12-14.

## Baseline (recorded 2026-12-14 ~23:00 UTC, before any edits)

- Repository: https://github.com/zachweiss4/InternAI (public clone over HTTPS)
- Branch: `main`; HEAD `27d5894e7ef9d9ffdb9875fea0d38bcbd583b203` ("Improve role search recall and bound stalled search requests")
- Remote `main` == `27d5894` at time of check (`git ls-remote`), so no newer remote work.
- Supplied ZIP `InternAI-latest-27d5894-Claude.zip`: `diff -rq` against the clone shows the only difference is the extra `CLAUDE-HANDOFF.md`. No pre-existing uncommitted changes.
- Working tree status: clean.
- Toolchain: Node v22.23.5, pnpm 11.0.7 (`pnpm install --frozen-lockfile` OK).
- `pnpm test`: 5 files, 52 tests passed. `pnpm typecheck`: passed.
- Deployment config: Vercel (`vercel.json`, build `npm run vercel-build` = prisma generate + migrate deploy + next build). Crons: application-reminders 09:00 UTC, weekly-digest Mon 08:00 UTC, job-alerts 08:00 UTC. CI: `.github/workflows/ci.yml` (typecheck, test, build).
- Session constraints: this container cannot reach `internai.dev` (egress allow-list) and has no provider API keys or Vercel credentials. GitHub push access was not linked at start (requested from owner).


## Production baseline (before changes)

Measured 2026-12-14 ~23:20 UTC from the owner's browser (unauthenticated `GET /api/search`, credentials omitted, no quota used), commit 27d5894:

| Query | Results | Time | Observed problems |
|---|---:|---:|---|
| software engineering | 111 | 9.2 s | Foreign roles in a US-default search (Toronto, Bengaluru IND, Warsaw); 12 identical-looking Amazon rows |
| swe | 68 | 6.7 s | |
| data analytics | 11 | 6.4 s | "Business Intelligence Intern Luxembourg", "Deep Learning Algorithm Engineering Intern" |
| product management or data science | 26 | 5.9 s | 23 product titles, **0** data-science titles (PM special case discarded the second field) |
| mechanical engineering | 124 | 7.3 s | ~87 software/data titles, 3 mechanical titles |
| electrical engineering | 115 | 6.5 s | ~9 EE-like titles |
| sofware enginering | 0 | 12.7 s | misspelling returned nothing |
| data science + location Florida | 0 | 6.7 s | |
| software engineering + Remote | 16 | 8.0 s | Poland/Canada/Armenia remote, "Horana, Western, LK", Bucharest, on-site Rochester |
| "Data science internship in New York, $5000+/month" | 26 | 6.1 s | only 9 in NY; Adobe London |
| internship | 254 | 4.8 s | |

No JSearch / Google Jobs / Adzuna / Bright Data result appeared in any query (only TheirStack, once). Production gave no way to tell whether those keys are missing or failing; the new diagnostics answer this (see "Remaining issues").

## Changes (all uncommitted work is Claude's; nothing pre-existing was modified)

### Reliability and performance — `src/lib/search/source-runtime.ts` (new), `internships.ts`, `api/search/route.ts`
- Per-search run (AsyncLocalStorage): one deadline (20 s interactive, 15 s alerts), one AbortSignal combined with the client's request signal, and a concurrency limiter (48) replacing unbounded fan-out.
- `trackedFetchText/Json`: the timeout covers headers **and** body (previously `withTimeout` raced only headers in some paths, and the Workday `https` path used an idle timeout that a trickling body could defeat). 5 MB body cap on Workday.
- Every source runs through `runSource`, which records ok / partial / empty / error / timeout / auth (401/403) / quota (402/429) / not_configured / skipped. Errors are no longer swallowed as "no results".
- Response carries `diagnostics {outcome, durationMs, sources[], failedSources, unconfiguredSources}` with outcome `results | no_matches | partial | all_failed | timeout`. Results from completed sources are always returned.
- When **no** results and every source failed / the run timed out, `/api/search` returns 503 `sources_unavailable` / 504 `search_timeout` with `Cache-Control: no-store` and **does not count the search against the free quota**.
- Eightfold variants run in parallel; Workday pages conditionally (next page only when the previous was full, ≤5 variants). TheirStack boost only if ≥5 s of budget remain, otherwise reported as `skipped`.
- Provider fetch caching: boards revalidate 3 h, keyed providers 6 h (cache keys unchanged, no secrets in keys).

### Query understanding — `src/lib/search/text-match.ts` (new), `internships.ts`
- Word-bounded matching with separator folding (`front-end` = `front end` = `frontend`; plural suffixes). Fixes `swe` matching "Sweden", `staff` matching "Staffing", `tax` matching "taxidermy", `meta` in "metadata".
- Conservative spelling correction: explicit table + one Damerau edit for words ≥7 letters against the role vocabulary, never for valid words/plurals; corrections are returned in `interpretation.corrections` and shown in the UI.
- Role intents rewritten (SWE, data analytics/BI, data science, ML/AI, PM/APM, finance, accounting, quant, business analyst, consulting, marketing, product design/UX, cybersecurity, mechanical, electrical, biomedical, civil, chemical, aerospace, industrial, research, operations, sales, HR). Combined queries ("PM or data science") keep every field and interleave provider queries in the order typed. PM is an ordinary intent (special case removed).
- Engineering disciplines suppress generic "engineering" expansion (mechanical no longer becomes software); unknown disciplines ("nuclear engineering") are matched as a phrase.
- Relevance per result: `title` (title names a requested field) or `related` (generic title + field in description). Employer name and location are never evidence. Related results are ranked lower and labelled "Related role".
- Natural-language parsing (`interpretSearchQuery`): "in <place>" only for recognised places, remote/hybrid/on-site, season; pay constraints are reported as "Not filtered" rather than silently applied or dropped.

### Location policy — `internships.ts` (`classifyLocation`, `matchesLocationFilter`)
Documented policy (default "US" search):
- Keep: explicit US; multi-location lists with any US option; genuinely unknown ("See posting", "Multiple locations", "Remote", "Americas", "North America"). Unknown locations are shown as "Location not listed — check posting".
- Exclude: explicitly foreign-only, including remote/hybrid restricted to a foreign country ("Remote - Canada", "Canada, Toronto; Canada, Remote").
- Ambiguous codes: `CA/IN/CO/DE…` are states unless next to a foreign city/country ("Pune, IN", "Vancouver, BC, CA", "DE-Berlin"); "Indianapolis" ≠ India; ISO-3 codes only when uppercase (so "swe" stays a query word).
- City/state filters use location evidence (NYC/SF/LA/DC shorthands, known cities → state). Worldwide / foreign searches unchanged.
- Test change: `tests/unit/location-filter.test.ts` previously asserted that partially ambiguous foreign-looking remote roles were kept; replaced with explicit-foreign-restriction exclusion plus a "keeps genuinely uncertain" test.

### Listing quality — `internships.ts`, `salary.ts` (new)
- Senior/full-time filters use the title only and only without an intern signal ("Staff Accountant Intern", "Product Manager Intern" kept; "Senior Software Engineer" dropped).
- Search pages are rejected as apply links; Google Jobs uses `apply_options`, prefers direct employer/ATS links. (Google Careers postings on google.com/about/careers are kept — see regression below.)
- No invented data: web/social results get a location only from a "Title - City" pattern, else "See posting"; Google Jobs without location → "See posting"; Adzuna predicted salaries dropped; salary parsed only with "$" and a stated period; JSearch salary only with `job_salary_period`; new `salaryPeriod` field shown as /hr, /wk, /mo, /yr (previously everything said "/mo"). Greenhouse `postedAt` uses `first_published`.
- Modality from explicit phrases with negation ("not remote" → on-site).
- Cross-source dedupe: canonical URL first; company+title+primary location only when an aggregator copy is involved, so distinct direct requisitions/locations are not merged. Merged results list all `sources`.

### Coverage — `src/lib/search/simplify-listings.ts` (new)
- New free source: SimplifyJobs public GitHub listings JSON (Summer2027 repo, fallback Summer2026; ~5,000 active entries). Cached in memory 2 h with stale fallback; one shared in-flight request; utm/ref params stripped; capped to the 250 newest matches per search.
- Keyed providers now report `not_configured` when their key is absent (previously silent).

### Client — `src/app/(custom)/search/search-island.tsx`
- Aborts the previous request on a new search; sequence guard drops stale responses; 45 s client timeout; unmount abort.
- Auto-search runs once per distinct URL (fixes an infinite request loop after a 402 or failure) and honours `location`/`company` URL params.
- Distinct UI for: results, no matches, partial (banner listing failed sources and why, Retry), all sources failed, timed out (Try again). Shows spelling corrections and ignored constraints. Salary with period; combined sources label.

### Alerts — `src/app/api/cron/job-alerts/route.ts`, `email/templates.ts`
- Same search code path (`searchInternshipsDetailed`) with a 15 s per-search deadline and a 42 s cron work budget; alerts not reached are counted as `deferred` and run next time.
- Outage ≠ "no new jobs": if every search for an alert failed/timed out with no results, the alert is **not** marked checked.
- Duplicate notifications: a cross-source `posting:<canonical url>` key is stored next to the result id in `JobAlertSentJob` (no schema change), so the same posting from another provider or a second field is not re-sent.
- `?dryRun=1` (still requires `CRON_SECRET`): runs searches, sends nothing, writes nothing, returns per-alert outcome (`would_send`, `initialize`, `no_new_jobs`, `no_jobs`, `unavailable`).
- Alert email and saved jobs show salary with its period (`salaryPeriod` added to the saved-job JSON contract, optional/backwards compatible).

### Evaluation — `tests/eval/*`, `vitest.eval.config.ts`, `package.json` script `eval:search`
- Offline replay of 497 real production listings (captured 2026-12-14 for 26 queries) through the new filter, graded by an independent title/location rubric. Report: `tests/eval/latest-report.md`.
- The replay found two defects in this change set that unit tests had missed, both fixed with regression tests: (1) every google.com URL was treated as a search page, which dropped all Google Careers postings; (2) vocabulary gaps ("Software Dev Engineer", silicon/VLSI, "Applied Science", audit/tax/controller for finance/accounting) and a too-loose "Product … Intern" rule that matched "Software Engineer, Internship - … Platform and Product".

### Not changed
- No dependency, Prisma schema, migration, environment-variable or `vercel.json` changes. `package.json` only gains the `eval:search` script.

## Tests and checks (final run, 2026-12-14)
- After 932a2e5: `pnpm test` 10 files **98/98 passed** (adds search-performance), typecheck, `next build`, biome on changed files all pass; `pnpm eval:search` numbers unchanged.
- `pnpm test` (1e01965): 9 files, **95/95 passed** (52 baseline + 43 new: search-quality, salary-and-text, search-reliability, job-alerts-cron, updated location-filter).
- `pnpm typecheck`: passed.
- `next build` with the CI environment (`SKIP_ENV_VALIDATION=1`, dummy DATABASE_URL etc.): passed.
- `biome check` on every changed file: clean. (Repository-wide `biome check` already had 19 errors in unrelated files at baseline; untouched.)
- `pnpm eval:search`: report written (results in CLAUDE-REVIEW-SUMMARY.md).
- Browser (headless Chrome against `next start` with `/api/search` responses controlled by Playwright): success, partial, no matches, empty+partial, all failed (503), server timeout (504), client timeout (API never answers; panel after ~45 s), 402 paywall (exactly 1 request, no loop), stale response (slow first search does not overwrite a newer one). All behaved as intended.

## Commits / deployments
| Commit | What | Vercel production deployment | CI `verify` |
|---|---|---|---|
| `1e01965` | Search overhaul (everything above) | id 8553029301, https://internai-vercel-ready-4tr64ab5t-z-weiss-projects.vercel.app, 2026-12-15 00:22 UTC | success |
| `932a2e5` | Post-deploy latency/diagnostics fix (below) | id 8553194205, https://internai-vercel-ready-oz8di4t7x-z-weiss-projects.vercel.app, 2026-12-15 00:31 UTC | success |
| `0ffff61` | Docs only | id 8553281988 | success |
| `13718e9` | `providerSecret()` trims spaces/quotes from provider keys; `diagnostics.sources[].detail` carries a short redacted provider message | id 8553639433 | success |
| `eb8d7db` | Google Jobs: drop the `site:` board filter and `num` (Google Jobs is its own vertical; the filter made every query return nothing); notes for every failed request | id 8579521995 | success |
| `a69207c` | Bright Data is best-effort (its timeouts no longer mark a search partial) | id 8580828080 | success |
| `60f2f95` | JSearch: read OpenWeb Ninja search-v2 answers (`data` is an object holding the jobs array, not an array) | id 8579636554 | success |

Pushed straight to `main` (fast-forward from 27d5894; GitHub had no newer commits at either push). Branch `claude/search-quality` also exists with 1e01965; its Vercel preview is behind Vercel auth, so it was not tested.

## Post-deploy finding and fix (`932a2e5`)
Production testing of 1e01965 found every search took **20–24 s** (baseline 6–9 s) and every search reported `partial`:
- ~5 s CPU scoring ~5,000 company-board results: `classifyLocation` re-normalised every alias per result, and query intents were recomputed per result. Fixed with a bounded memo (`memoizeString`) on `classifyLocation`, alias normalisation and `roleIntentsForQuery`/`roleIntentForQuery` (local profile: 5.2 s → 0.45 s). Regression test: `tests/unit/search-performance.test.ts`.
- SimplifyJobs downloads a ~13 MB JSON; on a cold instance this took ~13 s inside the request. It now waits at most 4 s (`SIMPLIFY_MAX_WAIT_MS`), serves a stale copy while refreshing in the background, and the download runs outside the per-search run (`runOutsideSearch`) so the search deadline cannot cancel it. A cold instance reports SimplifyJobs as `skipped` for that one request.
- Keyed providers answer 401/403 (`auth`). These are now reported in `diagnostics.unconfiguredSources` instead of marking every search `partial`.

## Production verification (after 932a2e5, 2026-12-15 ~00:40 UTC, unauthenticated, no quota used)
| Query | Results | Time | Outcome |
|---|---:|---:|---|
| software engineering | 251 | 6.4 s | results |
| mechanical engineering | 15 | 4.7 s (4.4 s re-run) | results |
| product management or data science | 256 | 4.8 s | results |
| marketing | 84 | 4.2 s | results |
| finance | 36 | 7.1 s | results |
| software engineering (repeat) | 254 | 9.5 s | results |

Every run: `failedSources` empty; `unconfiguredSources` = Google Jobs, JSearch, Bright Data, Adzuna, Social web, Web search. Per-source (mechanical engineering): Company job boards ok 6,089 raw results in 2.6 s; Company career sites partial (39 of 86 requests failed); SimplifyJobs ok (12 matches, cache warm); Google Jobs/JSearch/Bright Data/Social web/Web search `auth` (keys rejected); Adzuna `not_configured`. Top mechanical results were mechanical/thermal/robotics/HVAC/manufacturing roles, all US (baseline: ~87 of 124 were software/data titles).

## Provider keys (2026-12-15)
`detail` showed the actual causes: SerpAPI "Invalid API key", JSearch "You are not subscribed to this API", Bright Data "Token expired". The owner replaced the keys in Vercel at about 20:00 UTC. After 60f2f95, 4 live searches (data analytics, mechanical engineering, marketing, software engineering) took 4.9–8.4 s, all with outcome `results`:
- Google Jobs: 9–20 results per search (was 0 at baseline).
- JSearch: 11–23 per search (was 0). One request timed out once.
- Web search / Social web (SerpAPI): about 8 each.
- Bright Data: first `zone_not_found`. After the owner fixed the zone, every request timed out at 6.5 s. `a69207c` made it best-effort, so it can no longer mark a search partial. The owner then chose to turn it off (2026-12-15) and removed `BRIGHTDATA_API_KEY` from Vercel, because it duplicates Google Jobs via SerpAPI and waiting for it would slow every search. It now reports `not_configured`.
- Adzuna: still no key (optional).
- Known gap: some Google Jobs/JSearch apply links are aggregator pages (jobleads, dice, monster) when the employer link is missing.

## Cleanup, 2026-12-15
Plan: `docs/superpowers/plans/2026-12-15-codebase-cleanup.md` (design in `docs/superpowers/specs/`). Base `221a24a`. Net change for tasks 1–10: 65 files, 574 lines added, 3,219 removed (includes the 400-line design and plan documents). Search results are unchanged: after every task the offline replay (`pnpm eval:search`) left `tests/eval/latest-report.*` byte-identical, and typecheck, unit tests and a production build passed.

| Task | Commit | What changed |
|---|---|---|
| 1 | `f8449b3` | Deleted 21 unused files (14 UI primitives, 5 components, `lib/ai/use-chat.ts`, `lib/stripe-links.ts`) and 11 unused packages. |
| 2 | `d1705f7` | Deleted the template `/example` page and `/api/example`, `/api/example-secure`. |
| 3 | `a8613c1` | Deleted the unused PDF module (`/api/pdf/document`, `pdf-lib`) and `/api/stripe-billing/verify`. `/api/payment/poll` is untouched. |
| 4 | `6bc0ae6` | **Behavior change (owner-approved):** deleted `/api/ai/chat` (it relayed anyone's request to the site's AI key without sign-in) and `/api/ai/chat-guarded`. Resume analysis still uses `generateObject`. |
| 5 | `b5c0a41` | Removed the Bright Data provider (already switched off by the owner). Saved jobs with that source label still parse (test added). |
| 6 | `048e2a2` | Removed `lib/alerts/ensure-schema.ts`, which re-ran DDL that migrations `20260707000004`–`20260708000000` already apply. |
| 7 | `ce6f32b` | **Behavior change (owner-approved):** `/api/upload` only extracts resume text; nothing is uploaded to Vercel Blob any more. A file the parser rejects returns an error, and a scanned or image-only file with no readable text returns 422 with a message (commit after review) instead of silently saving empty text. Deleted `/api/upload/extract` and `@vercel/blob`. |
| 8 | `f839296` | **Behavior change (owner-approved):** removed the weekly-digest cron (it needed Adzuna keys production does not have, so it sent nothing). `vercel.json` lists two crons. |
| 9 | `ecfb083` | Deleted dead exports (`searchInternships`, `isUnverifiedLocation`, two example email templates, two `PaywallResponseSchema` copies). |
| 10 | `1b7b578` | Merged duplicates: one `escapeHtml`, one worldwide-location check (the route now also recognises "international" and "outside US", which the library already treated the same way; test added), one Workday JSON helper, a `ScoringContext` object, one memo helper. |
| 11 | this commit | Docs list each search key with its source (adds `JSEARCH_API_KEY`), lint is clean (0 errors) and runs in CI, `pnpm audit:unused` (knip) added, stale "Drift = commit rejected" headers reworded, home page component renamed. |

Notes:
- Tests: 101 before, 106 after (1 Bright Data test removed; 4 upload-route tests, 1 retired-label test, 1 worldwide-words test added).
- `pnpm audit:unused` after the cleanup: no unused files; 61 unused exports remain (mostly search functions exported only for tests and unused parts of kept UI primitives); `tailwindcss` and `tw-animate-css` are reported unused but are loaded from CSS.
- The "Drift" comment in two old migration files was left alone: editing an applied migration changes its checksum.
- Existing data: no migration added or removed. Resume files uploaded to Vercel Blob before this change are not deleted by it and stay publicly readable by URL until the owner deletes the `resumes/` folder in the Vercel Blob store. No URL was ever saved in the database, so nothing in the app uses them.
- Independent review of the whole branch (fresh reviewer, 2026-12-15): no critical findings; one important finding fixed (text-less resume, test added, 106 tests).
- Still to ship from the plan: Task 12 (search requires sign-in), after the search improvements are verified on production.
- Rollback: `git revert --no-commit 221a24a..<last cleanup commit> && git commit` and push, or promote the `221a24a` deployment in Vercel. `BLOB_READ_WRITE_TOKEN` and `BRIGHTDATA_*` would need to be set again only if those features were wanted back.

### Cleanup deployed and verified (2026-12-15 ~23:40 UTC)
`574d1ef` on `main`: CI `verify` (typecheck, lint, test, build) success; Vercel production deployment 8584354575 success. Checked unauthenticated from the owner's browser:
- `/health` 200. `/api/search?q=data analytics` 200 in 7.7 s (first search after the deploy), 285 results, outcome `results`, no failed sources. Sources: Company job boards ok, SimplifyJobs ok (250), Google Jobs ok (10), JSearch ok (30), Social web ok (8), Web search ok (8), Company career sites and Company site pages partial (as before), Adzuna not configured. Bright Data no longer appears.
- GET `/example`, `/api/example`, `/api/ai/chat`, `/api/stripe-billing/verify`, `/api/cron/weekly-digest` all 404. `/api/upload` POST 401 and `/api/cron/job-alerts` 401 (still protected).
- POST to the deleted routes (`/api/ai/chat`, `/api/pdf/document`, `/api/upload/extract`) returns the site's HTML "not found" page with status 200, exactly as a POST to a made-up path does. The routes are gone; the 200 status on POST to unknown paths is existing site behavior, not changed here.
- Not verified by Claude (needs a signed-in person): a signed-in search, and a PDF/DOCX resume upload on the profile page, including a scanned PDF (should show "No readable text found").

## Search improvements, 2026-12-15/16 (DEPLOYED: `af345e1` at 2026-12-16 00:42 UTC, fixes `34e7295` at 00:58 UTC, sign-in gate `457b3e3` pushed with this document)
Design: `docs/superpowers/specs/2026-12-15-search-improvements-design.md`. Plan: `docs/superpowers/plans/2026-12-15-search-improvements.md`. Base `574d1ef`. The owner asked for all seven items. Search is still not exhaustive; what was measured and what is still weak is below.

| Item | Commit | What changed |
|---|---|---|
| Failure detail | `b039c71` | Each source in `diagnostics.sources[]` can carry `failures`: up to 10 `{target, kind, status?, count}` entries, where `target` is a host name only (never a URL or query string). Shows which employer sites fail inside "Company career sites". |
| Replay metrics | `7bd0930` | `presentationMetrics` in `tests/eval/rubric.ts`: aggregator links in the top 50, job-site names shown as the company, repeated company+title, share older than 60 days. The table is in `tests/eval/latest-report.md` (snapshot of 2026-12-15, commit `7973797`). |
| Employer links and names | `589811c`, `55b6faa` | When copies of a posting are merged, the employer or ATS link wins over a job-board link. A card whose only link is a job board carries `applyVia` (the site). Web and social results take the employer from the link or the listing title ("Acme hiring …", "… at Acme \| LinkedIn"); a job site's own name is never shown as the employer, and a result with no readable employer is dropped. Announcements and questions ("We're hiring", "Who is hiring?", "Top 10 companies hiring") are not read as employers. |
| Ranking | `5e14b71` | "Most relevant" orders by the shown percent plus an adjustment: -8 when the only link is a job board, -6 at 60+ days old, -14 at 120+ days. Undated listings are not penalised. Nothing is removed. Listings 60+ days old carry `ageFlag: 'older'`. |
| One card per role | `2c914ca` | Search page only: the same employer + title in several locations is one card with `otherLocations` (up to 25, each with its own id and link) and `otherLocationCount`. The location filter is applied first, so only matching locations are listed. Alerts still get one row per location. |
| Card labels | `6caba9d`, `55b6faa` | "Apply on <site>" for job-board links; ", may be closed" after the date of older listings; "<location> + N more locations" with a list. A card counts as saved or applied when any of its locations is. "Mark as Applied" records the listing whose link was opened last. |
| Widen thin searches | `7769f96` | Search page only, when fewer than 25 cards, a named field and no company filter: (1) title matches for up to two related fields (table `RELATED_FIELDS`) from listings already fetched and the in-memory SimplifyJobs list, no extra requests; (2) if still thin with 5 s of budget left, the next Google Jobs page (`next_page_token`) and next JSearch page (`cursor`) for the first query, plus the related fields on JSearch. At most 1 extra SerpAPI and 3 extra JSearch requests. Related listings carry `relatedField`, show at most 55%, and always sort after direct matches. `interpretation.widenedWith` lists the fields; the page says "Few direct matches. Also showing: …". New field recognised: information systems (information systems/technology, MIS, IT analyst/support, systems analyst). |
| Repeat-search cache | `917def2`, `55b6faa` | Search page only: listings of a complete search are kept in server memory for 30 minutes (20 searches at most, searches with more than 2,000 passing listings are not kept). Key: query, location, company, season, worldwide flag, widening. A repeat search makes no provider requests and is scored, ranked and grouped for the caller's own profile; scores and fit reasons are never stored. Not stored when a source failed (error, timeout, quota) or SimplifyJobs was skipped. Quota counting is unchanged. `diagnostics.cache` says `hit` (with `ageMs`) or `miss`. The cache is per server instance, so a repeat that lands on another instance is a miss. |
| Page order | `7769f96` | The page used to re-sort by the shown percent, which would have undone the ranking adjustments. Results now carry `rankScore` and the page sorts with it. |
| Live fixes | `34e7295`, `bb83753` | Found by measuring production after the deploy, each fixed test-first: (1) a repeat (cached) search dropped its related-field listings when the extra results page had lifted the direct matches past 25 (accounting, Remote: 41 cards uncached, 33 on the repeat); the cache entry now records that the search widened. (2) A thin search re-ran the place and employer filters on about 6,000 job-board listings for every related field and every re-score; one search now asks once per listing. (3) "Miami, Florida" returned nothing where "Miami, FL" returned five listings: a city followed by a state now matches every spelling of the state, in both directions, also "Miami FL" and "Miami, FL, USA". (4) NYC, SF and LA as a location filter match the cities they stand for, and listings written "NYC" satisfy "New York, NY". |
| Sign-in gate | `457b3e3` | Cleanup plan Task 12, approved by the owner: `GET /api/search` answers 402 `{ paywallReason: 'unauthenticated' }` to a signed-out visitor before any quota read or provider request; the page shows its existing "Sign in to search internships" prompt. Signed-in behaviour is unchanged (3 searches a day free, unlimited on a paid plan). From here on, production search cannot be measured without an account. |

### Checks
On the final code (run in the build container, 2026-12-16): typecheck ok; unit tests 165 passed in 14 files (106 before this work); lint ok; `pnpm eval:search` 2 passed; production build ok. CI `verify` passed on `af345e1` and `34e7295`. The card labels were also looked at in a local production build with a stubbed search response.

### Live before and after (production, unauthenticated, same 28 searches, same browser)
Before = `574d1ef` at 2026-12-15 23:47 UTC. After = `af345e1` at 2026-12-16 00:45 UTC. Counted over the first 60 results of each search: job-board links and older listings among the first 50; job-site name = a card whose company is "LinkedIn", "Indeed" and so on; repeated = extra cards with the same company and title. One run each, so single numbers carry provider noise (which answers were cached, which providers timed out).

| Search | Time before | Time after | Results before | Results after | Job-board links | Job-site name | Repeated role | Older (60+ days) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| software engineering | 28.1 s | 7.1 s | 60 | 60 | 4 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| swe | 6.9 s | 6.4 s | 60 | 60 | 4 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| sde | 8.4 s | 7.5 s | 60 | 60 | 3 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| front-end developer | 8.5 s | 6.0 s | 60 | 60 | 3 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| data analytics | 4.3 s | 4.8 s | 60 | 60 | 8 to 0 | 0 to 0 | 1 to 0 | 0 to 0 |
| business intelligence | 7.8 s | 4.5 s | 60 | 60 | 8 to 0 | 0 to 0 | 1 to 0 | 0 to 0 |
| data science | 10.3 s | 8.2 s | 60 | 60 | 7 to 0 | 0 to 0 | 0 to 0 | 0 to 0 |
| machine learning | 8.1 s | 8.2 s | 60 | 60 | 3 to 0 | 0 to 0 | 0 to 0 | 0 to 0 |
| ai | 8.2 s | 6.4 s | 60 | 60 | 3 to 0 | 0 to 0 | 0 to 0 | 0 to 0 |
| product management | 4.7 s | 5.9 s | 60 | 60 | 4 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| apm | 8.2 s | 3.7 s | 60 | 60 | 4 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| mechanical engineering | 60.1 s | 4.1 s | 60 | 45 | 19 to 6 | 9 to 0 | 1 to 0 | 5 to 5 |
| electrical engineering | 8.2 s | 8.1 s | 60 | 60 | 6 to 0 | 0 to 0 | 1 to 0 | 0 to 0 |
| finance | 4.2 s | 4.3 s | 60 | 60 | 15 to 0 | 0 to 0 | 0 to 0 | 0 to 0 |
| accounting | 7.8 s | 7.7 s | 60 | 60 | 15 to 14 | 0 to 0 | 1 to 0 | 8 to 1 |
| marketing | 60.1 s | 5.4 s | 60 | 60 | 25 to 0 | 2 to 0 | 0 to 0 | 0 to 0 |
| ux design | 8.2 s | 4.0 s | 55 | 54 | 15 to 12 | 0 to 0 | 2 to 0 | 5 to 1 |
| cybersecurity | 11.4 s | 4.3 s | 60 | 60 | 22 to 6 | 2 to 0 | 5 to 0 | 1 to 2 |
| product management or data science | 4.8 s | 5.0 s | 60 | 60 | 5 to 0 | 1 to 0 | 0 to 0 | 0 to 0 |
| sofware enginering | 5.1 s | 6.7 s | 60 | 60 | 3 to 0 | 0 to 0 | 2 to 0 | 0 to 0 |
| data science, Florida | 8.0 s | 11.8 s | 19 | 46 (27 related) | 9 to 14 | 0 to 0 | 1 to 0 | 3 to 6 |
| software engineering, Remote | 7.4 s | 6.0 s | 26 | 32 | 3 to 5 | 0 to 0 | 0 to 0 | 1 to 1 |
| software engineering, Texas | 9.1 s | 5.9 s | 25 | 60 (76 in all) | 11 to 3 | 0 to 0 | 1 to 0 | 0 to 3 |
| software engineering, New York | 8.4 s | 5.2 s | 60 | 60 | 11 to 1 | 0 to 0 | 1 to 0 | 0 to 4 |
| internship | 7.7 s | 4.5 s | 60 | 60 | 0 to 0 | 0 to 0 | 1 to 0 | 0 to 0 |
| software engineering (worldwide) | 8.7 s | 8.1 s | 60 | 60 | 1 to 0 | 0 to 0 | 1 to 0 | 0 to 0 |
| business technology, Miami, FL | 6.1 s | 15.4 s | 3 | 5 (3 related) | 2 to 3 | 1 to 0 | 0 to 0 | 1 to 1 |
| accounting, Remote | 4.2 s | 6.2 s | 24 | 41 (8 related) | 15 to 26 | 0 to 0 | 0 to 0 | 0 to 0 |
| **Total / median** | median 8.2 s | median 6.0 s | | | 228 to 90 | 15 to 0 | 30 to 0 | 24 to 24 |

Reading it:
- Better: cards that named a job site as the employer went from 15 to 0; repeated company-and-title cards from 30 to 0; job-board links among the first 50 from 228 to 90 (18 searches now show none). Searches with a failed source: 14 of 28 before, 3 of 28 after (Social web once, Web search twice), which is provider luck as much as code.
- Not better: older listings among the first 50 did not drop in total (24 and 24). They fell where newer listings were plentiful (accounting 8 to 1, ux design 5 to 1) and rose where a location search now shows more listings overall. The age adjustment only reorders; it removes nothing.
- Worse, then fixed: the thin searches that widen took longer (business technology, Miami 6.1 s to 15.4 s; data science, Florida 8.0 s to 11.8 s). About 7 s of the first was the repeated filtering fixed in `34e7295`. Re-measured on `34e7295` at 01:05 UTC: business technology, Miami, FL 7.1 s; Miami, Florida 5.6 s with 7 results (was 0); accounting, Remote 4.4 s; data science, Florida 4.5 s. Those re-runs had the second provider page already cached, so a cold thin search will still take a few seconds longer than a normal one.
- More job-board links on widened searches (accounting, Remote 15 to 26): the extra JSearch page brings listings whose only link is a job board. They are labelled "Apply on <site>" and rank below employer links, but they are there.
- Widening: business technology, Miami showed "business analyst" listings; accounting, Remote showed "finance"; data science, Florida showed "data analytics" and "machine learning". The extra Google Jobs and JSearch pages answered `ok` in all three searches that used them.
- Repeat-search cache: a repeat answered in 0.06 to 0.23 s with `diagnostics.cache.status: "hit"` when it reached the server instance that had answered before, and was a normal `miss` otherwise (Vercel ran at least two instances). Of four repeats in the first run two were hits; after `34e7295`, three of three.
- Times of 11 further uncached searches on `34e7295`: 4.0 to 9.9 s.

### Career sites that fail (plan Task 3)
The per-host failure lists from 30 uncached searches: every repeated failure was HTTP 429 (rate limiting), none a plain 4xx. `adobe.wd5.myworkdayjobs.com` in 18 searches (227 rejected requests), `nvidia.wd5.myworkdayjobs.com` in 22 (331), `apply.careers.microsoft.com` in 19 (94), `jobs.apple.com` in 31 (one request each), `metacareers.com` in 22 (86). Nothing was switched off: the baseline snapshot holds listings from all five through these same sources, so they work when not rate limited, and about 90 test searches in an hour may themselves have caused the limits. This is the cause of "Company career sites" being `partial` in 28 of 30 searches. Open question for the next pass: stop paging a Workday tenant after its first 429 in a search (Adobe and NVIDIA send a dozen or more doomed requests per search).

### Review
Independent review (fresh reviewer, whole branch, 2026-12-16): no critical findings. Fixed in `55b6faa`: invented employer names on web and social results (and "Embed" for embedded Greenhouse forms); a second full scoring pass on every uncached search; a cache key that treated all non-Latin queries as the same search; "Mark as Applied" recording a location the person did not open. Not fixed, by decision (small, listed for the next pass):
- The cache also keeps searches where a source was only partly successful, or where the widening requests were skipped for lack of time; a repeat within 30 minutes gets the same (possibly shorter) list.
- Two postings of one role in the same city fold into "+ 1 more location"; folded copies lose their own "Apply on" and "may be closed" labels.
- Saved or applied state is missed when the saved copy is beyond the 25 listed locations of a card.
- wellfound.com, handshake.com, reddit.com and x.com count as job sites for naming but not for the "Apply on" label or the -8 adjustment.
- The information systems field can match "it internship" across punctuation in a description of a generally titled listing.
- In "newest" order, undated ties can differ slightly between server and page; switching the sort on the page does not refetch.
- No test asserts that the alert cron never turns on grouping, widening or the cache (the code passes none of them).
- (Fixed after the live run, see "Live fixes": the cache no longer drops related listings on a repeat.)

### Findings recorded while building (not fixed)
- Most direct matches show 100% because the score reaches its cap, so among strong matches the order comes from the link and age adjustments and then the date; a profile rarely reorders them.
- Social web and Web search still time out at the 6.5 s request limit in some searches (3 of 28 in the after run, about half in the before run).
- A job saved in the current page session cannot be unsaved until the page is reloaded (older behaviour).
- The repeat-search cache lives in each server instance's memory, so it helps only some repeats; a shared store would be a new service.
- A city-and-state search matches that city only as written by the listing; "Coral Gables, FL" is not "Miami, FL", and a listing that says only "Miami" does not match "Miami, FL".

Rollback for this section: `git revert --no-commit 574d1ef..HEAD && git commit` and push, or promote the `574d1ef` deployment in Vercel. To undo only the sign-in requirement, revert `457b3e3`. No database change is involved.

## Rollback
- `git revert a69207c 60f2f95 eb8d7db 13718e9 932a2e5 1e01965` and push (Vercel redeploys), or promote the previous deployment (27d5894) in Vercel. No data migration to undo; extra `posting:` rows in `JobAlertSentJob` are harmless (they only suppress re-sends) and age out after 180 days.

## Remaining issues / known gaps
- Coverage is not exhaustive and never will be. **Confirmed cause of the baseline gap:** in production, the Google Jobs (SerpAPI), JSearch, Bright Data, Social web and Web search keys are rejected with 401/403, and Adzuna has no key. They contribute nothing until the owner fixes those keys in Vercel; no code change is needed.
- "Company career sites" has many failing requests per search (e.g. 39 of 86). Investigated 2026-12-16: they are HTTP 429 rate limits from five employers' own sites (see "Career sites that fail"); nothing was switched off.
- Evaluation rubric is heuristic and written by the same author; descriptions were not captured, so description-only matches are under-counted. Mechanical-engineering recall in the replay pool is 33% (mostly rubric over-breadth: robotics/automotive/structural titles), data analytics 63%.
- SimplifyJobs coverage is US-tech-centric (software, data, hardware, PM, quant).
- Alert cron dry run (`GET /api/cron/job-alerts?dryRun=1` with the cron secret) not run: the secret is not available to Claude.

## How the evaluation snapshot was captured (to refresh it)
Current fixture: `tests/eval/fixtures/production-snapshot-2026-12-15.json`, captured 2026-12-15 23:47 UTC from production commit `574d1ef` (before the search improvements): the first 40 results of 28 searches, 607 unique listings.
From a browser that can reach internai.dev (while signed out this now needs an account, see the sign-in gate), `fetch('/api/search?q=…', {credentials:'omit'})` for each query in the fixture's `rows`, collecting unique results into `corpus` as `[title, company, location, source, host, modality, salaryMin, salaryMax, ageDays, sources]` and per-query index lists (`rows`: `[params, clientMs, corpusIndexes, totalResults]`). `ageDays` is whole days between `postedAt` and the capture, null when undated. Apply URLs are reduced to their host because the transfer channel blocks query strings; the replay synthesises `https://<host>/jobs/<700000+i>`. The JSON was moved in 93 pieces of 880 characters, each checked with a djb2 hash on both ends, and the whole with `d925bf8e` (81,476 characters in the compact transfer form). The replay pins the clock to `capturedAt`.
