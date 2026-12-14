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
- `pnpm test`: 9 files, **95/95 passed** (52 baseline + 43 new: search-quality, salary-and-text, search-reliability, job-alerts-cron, updated location-filter).
- `pnpm typecheck`: passed.
- `next build` with the CI environment (`SKIP_ENV_VALIDATION=1`, dummy DATABASE_URL etc.): passed.
- `biome check` on every changed file: clean. (Repository-wide `biome check` already had 19 errors in unrelated files at baseline; untouched.)
- `pnpm eval:search`: report written (results in CLAUDE-REVIEW-SUMMARY.md).
- Browser (headless Chrome against `next start` with `/api/search` responses controlled by Playwright): success, partial, no matches, empty+partial, all failed (503), server timeout (504), client timeout (API never answers; panel after ~45 s), 402 paywall (exactly 1 request, no loop), stale response (slow first search does not overwrite a newer one). All behaved as intended.

## Commits / deployments
- Local commit on `main` (see `git log`); **not pushed**: GitHub push access for this session is not linked (`add_repo` → "link your GitHub account"). Production is unchanged and still runs 27d5894.

## Rollback
- Before deploy: nothing to roll back.
- After deploy: `git revert <this commit>` and push (Vercel redeploys), or promote the previous deployment (27d5894) in Vercel. No data migration to undo; extra `posting:` rows in `JobAlertSentJob` are harmless (they only suppress re-sends) and age out after 180 days.

## Remaining issues / known gaps
- Coverage is not exhaustive and never will be; Google Jobs/JSearch/Adzuna/Bright Data appear to contribute nothing in production — after deploy, read `diagnostics.unconfiguredSources`/`failedSources` to see whether keys are missing or failing.
- Evaluation rubric is heuristic and written by the same author; descriptions were not captured, so description-only matches are under-counted. Mechanical-engineering recall in the replay pool is 33% (mostly rubric over-breadth: robotics/automotive/structural titles), data analytics 63%.
- SimplifyJobs coverage is US-tech-centric (software, data, hardware, PM, quant).
- Production verification after deploy not yet done.

## How the evaluation snapshot was captured (to refresh it)
From a browser that can reach internai.dev, `fetch('/api/search?q=…&limit=250', {credentials:'omit'})` for each query in `tests/eval/fixtures/production-snapshot-*.json` `rows`, collecting unique results into `corpus` as `[title, company, location, source, host, modality, salaryMin?, salaryMax?]` and per-query index lists. Apply URLs were reduced to their host because the transfer channel blocked query strings; the replay synthesises `https://<host>/jobs/<700000+i>`. Integrity was checked with a djb2 hash on both ends (`efcb3d6f`, 76,474 chars).
