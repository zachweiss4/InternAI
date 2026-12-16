# CLAUDE-REVIEW-SUMMARY — InternAI search quality & reliability

Author: Claude (Opus 5.5), 2026-12-14. Base commit `27d5894` (identical to the supplied ZIP apart from CLAUDE-HANDOFF.md). Full per-change detail, baseline measurements and rollback are in `CLAUDE-CHANGELOG.md`.

## Production status as first delivered (2026-12-14; superseded by the 2026-12-16 update below)
**Deployed** to https://internai.dev at commit `932a2e5` (search overhaul `1e01965` + post-deploy latency fix `932a2e5`), Vercel production deployment 8553194205, CI `verify` green. Production after the fix: 6 test searches took 4.2–9.5 s (baseline 6–9 s), all `results`, no failed sources. Details, the post-deploy regression that was found and fixed, and rollback are in `CLAUDE-CHANGELOG.md`. A patch against 27d5894 and a source ZIP are provided alongside this file.

**Owner action:** Google Jobs (SerpAPI), JSearch, Bright Data, Social web and Web search keys are rejected by their providers (401/403) and Adzuna has no key, so those sources add nothing. Fixing them in Vercel's environment variables is the biggest remaining coverage gain.

## Update 2026-12-16: cleanup and search improvements deployed, search now needs sign-in
- **Deployed to production (`main`):** the codebase cleanup (`574d1ef`), seven search improvements (`af345e1`: employer links and names, link and age ranking, one card per role, card labels, widening thin searches, a 30-minute repeat-search cache, per-host failure detail), four fixes found by measuring production afterwards (`34e7295`, `bb83753`), and the sign-in requirement for `GET /api/search` (`457b3e3`, approved by the owner; signed-out requests get 402 `unauthenticated`).
- **Measured live, 28 searches before and after** (table in `CLAUDE-CHANGELOG.md`): job-site names shown as the employer 15 to 0; repeated company-and-title cards 30 to 0; job-board links among the first 50 results 228 to 90; median time 8.2 s to 6.0 s (one run each, provider noise included). Older listings among the first 50 did not drop overall (24 and 24). Thin searches that widen were slower at first (up to 15.4 s); after the fix the same searches took 4.4 to 7.1 s with the second provider page cached.
- **Checks on the final code:** 165 unit tests, typecheck, lint, offline replay (new 2026-12-15 snapshot, 607 listings, with a presentation-metrics table) and build pass. An independent whole-branch review found no critical issues; its important findings are fixed and the minor ones are listed in the changelog.
- **Not verified:** nothing was tested signed in (Claude has no account): a signed-in search, the daily limit and resume upload still need the owner's check. The alert cron dry run was not run (no cron secret).
- Search is still not exhaustive. Known gaps are listed in the changelog: rate-limited employer sites (Adobe, NVIDIA, Microsoft, Apple, Meta answer 429 in most searches), score saturation at 100%, a per-instance cache, Social web and Web search timeouts.

For Codex, in addition to the list at the end: review `relatedFieldsFor` / `RELATED_FIELDS` and the new information-systems field for over-broad matches; `cacheablePool` / `searchCacheKey` for anything personal reaching the cache; `employerFromListingTitle` / `looksLikeEmployerName` for employers wrongly dropped (lower-case brand names); the token-based second page for Google Jobs and JSearch; `cityStateAliasesForFilter` for a trailing two-letter word wrongly read as a state; the per-search `eligibility` memo in `scoreCandidates` (it assumes place and employer filters are the same for every pass of one search); and whether Workday paging should stop at the first 429.

## What improved (evidence)
Offline replay of 497 real listings that production returned for 26 queries on 2026-12-14 (`pnpm eval:search`, report in `tests/eval/latest-report.md`). "Precision" = rubric-relevant / (relevant + irrelevant) among returned results; ambiguous items excluded.

| Query | Prod n | Prod precision | Prod irrelevant | New n | New precision | New irrelevant | Dropped good | Pool relevant | New pool recall |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| software engineering | 113 | 62% | 28 | 52 | 100% | 0 | 1 | 58 | 86% |
| swe | 73 | 73% | 17 | 50 | 100% | 0 | 0 | 58 | 86% |
| sde | 68 | 72% | 16 | 46 | 100% | 0 | 0 | 58 | 86% |
| front-end developer | 73 | 5% | 19 | 50 | 100% | 0 | 0 | 2 | 100% |
| data analytics | 11 | 50% | 5 | 6 | 100% | 0 | 0 | 8 | 63% |
| business intelligence | 11 | 50% | 5 | 6 | 100% | 0 | 0 | 8 | 63% |
| data science | 28 | 64% | 5 | 22 | 100% | 0 | 0 | 11 | 100% |
| machine learning | 38 | 79% | 7 | 29 | 100% | 0 | 0 | 60 | 100% |
| ai | 164 | 27% | 108 | 43 | 100% | 0 | 0 | 60 | 100% |
| product management | 24 | 62% | 8 | 15 | 100% | 0 | 0 | 14 | 93% |
| apm | 21 | 72% | 5 | 15 | 100% | 0 | 0 | 14 | 93% |
| mechanical engineering | 115 | 9% | 29 | 3 | 100% | 0 | 0 | 12 | 33% |
| electrical engineering | 133 | 26% | 34 | 11 | 100% | 0 | 1 | 24 | 96% |
| finance | 43 | 59% | 14 | 28 | 100% | 0 | 0 | 27 | 96% |
| accounting | 43 | 31% | 18 | 8 | 100% | 0 | 0 | 11 | 100% |
| marketing | 44 | 54% | 13 | 31 | 100% | 0 | 0 | 17 | 100% |
| ux design | 18 | 80% | 3 | 14 | 100% | 0 | 0 | 17 | 100% |
| cybersecurity | 7 | 67% | 1 | 4 | 100% | 0 | 0 | 8 | 100% |
| product management or data science | 24 | 59% | 9 | 14 | 100% | 0 | 0 | 25 | 96% |
| sofware enginering | 0 | n/a | 0 | 0 | n/a | 0 | 0 | 58 | 86% |
| data science @ Florida | 0 | n/a | 0 | 0 | n/a | 0 | 0 | 0 | n/a |
| software engineering @ Remote | 16 | 13% | 14 | 2 | 100% | 0 | 0 | 2 | 100% |
| software engineering @ Texas | 1 | n/a | 0 | 0 | n/a | 0 | 0 | 2 | 50% |
| software engineering @ New York | 22 | 100% | 0 | 14 | 100% | 0 | 0 | 14 | 100% |
| internship | 241 | 71% | 55 | 162 | 100% | 0 | 0 | 245 | 100% |
| software engineering (worldwide) | 147 | 95% | 5 | 99 | 100% | 0 | 1 | 130 | 93% |

Across all queries production returned 578 rubric-relevant listings; the new code drops 3 of them (reviewed below).

Reading the table honestly:
- Precision rises everywhere, mostly by removing foreign-only and off-field results (e.g. mechanical: 115 results, ~9% relevant → 3 results, all relevant). Fewer results is the intended effect, but it also means smaller result counts for disciplines where the providers return few real matches.
- 100% precision partly reflects that the rubric and the new matcher share vocabulary. The rubric is independent code (`tests/eval/rubric.ts`) but written by the same author; it is not human judgment. Rubric v1 had two bugs (state codes vs "DE-Berlin"/"QC, CA"; cross-field terms counted as relevant), fixed in v2 and documented in the rubric header.
- Only 3 rubric-relevant production results are dropped across all queries, and they are the same listing: "Performance Engineering Intern, Platform Performance and Power" (NVIDIA) in the SWE, EE and worldwide-SWE searches. Its title names no field, so it is genuinely ambiguous; the rubric counted it via the word "platform".
- Pool recall shows what the filter would keep if providers returned it. It does not measure retrieval: no network calls are made in the replay.
- "sofware enginering" returned 0 in production; with correction the same filter keeps 86% of the SWE pool.

Other verified behaviour:
- Unit/regression suite 95/95; typecheck; production build; biome clean on changed files.
- Headless Chrome against `next start` with controlled `/api/search` responses: success, partial (banner names the failed source and reason), no matches, empty-but-partial, all failed (503), server timeout (504), client timeout (45 s), 402 paywall (1 request, no loop), stale response discarded.
- Alerts: tests with mocked DB/search/email cover outage (not marked checked, no email), cross-provider duplicate (one email, not re-sent next run), partial results still sent, dry run (no email, no writes), cron secret enforced.

## Key design decisions
1. **US-default location policy**: explicit foreign-only (including foreign-restricted remote) is excluded; unknown is kept and labelled. This changes one pre-existing test intentionally.
2. **Outages are not empty results**: 503/504 with diagnostics and no quota use when nothing succeeded; partial results are returned with a banner.
3. **Relevance tiers instead of keyword OR**: title evidence beats description; employer/location never count.
4. **No invented data**: unknown location/salary period/apply link stay unknown.
5. **SimplifyJobs** added as the only new source because it is free, public and needs no key; all other providers unchanged.
6. **Alert dedupe without a migration**: a second key per posting in the existing table.

## Limitations, skipped or failed checks
- First deploy (1e01965) made searches ~20 s; found by post-deploy testing and fixed in 932a2e5. Alert cron dry run not run (cron secret unavailable).
- No live provider calls from this container (egress allow-list): keyed providers, Greenhouse/Lever/Workday etc. were exercised only through mocks and the production snapshot. Real provider behaviour after deploy must be checked via `diagnostics`.
- Snapshot has no descriptions, and its apply URLs were reduced to host + synthetic posting path for transfer (`qh-`/`/jobs/<n>`), so URL-based checks in the replay are approximate.
- Repository-wide lint was already failing at baseline (19 errors in unrelated files); not addressed.
- The 45 s client timeout and 60 s `maxDuration` assume the Vercel plan allows 60 s functions (it already declared 60 s for the alert cron).

## What Codex should review next
1. `src/lib/search/internships.ts` location section (`classifyLocationSegment`, `classifyLocation`) — the policy is the biggest behaviour change; check against real ATS formats you know.
2. `roleIntentsForQuery` / `roleRelevanceForResult` and the intent vocabularies — look for over-narrow terms (mechanical recall) and any field the owner cares about that has no intent.
3. `source-runtime.ts` — AsyncLocalStorage propagation through every provider path; confirm no provider bypasses `trackedFetch*` / `runLimited`.
4. `api/cron/job-alerts/route.ts` — run `GET /api/cron/job-alerts?dryRun=1` with the cron secret against production before the next 08:00 UTC run.
5. Provider keys were fixed by the owner on 2026-12-15 (Google Jobs, JSearch and SerpAPI web/social answer; Bright Data was turned off; Adzuna has no key). "Company career sites" failures are 429 rate limits (see changelog).
7. `simplify-listings.ts` cache: per-instance module memory; check memory use on Vercel.
6. Re-run `pnpm eval:search` after any matcher change; refresh the snapshot periodically (method in CLAUDE-CHANGELOG.md).
