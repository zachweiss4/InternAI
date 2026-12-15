# Codebase Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete about 2,400 unused or duplicated lines and 12 packages from InternAI and apply four approved behavior changes, without changing search results.

**Architecture:** Ordered small commits on branch `claude/cleanup-and-search`, deletions first, each independently verified and revertible. Tasks 1–11 ship together at Checkpoint A. Task 12 (sign-in gate) ships last, after the separate search-improvement plan has been verified on production, because it ends unauthenticated live testing.

**Tech Stack:** Next.js 16 app router, TypeScript 5.9, Prisma 6, vitest 3, biome 2.3, pnpm 11, Node 22.

**Spec:** `docs/superpowers/specs/2026-12-15-codebase-cleanup-design.md`

## Global Constraints

- Search results must not change: after every task, `pnpm eval:search` leaves `tests/eval/latest-report.md` and `.json` byte-identical (`git status --short tests/eval` prints nothing).
- Every task ends green on the **standard check**:
  `SKIP_ENV_VALIDATION=1 npx tsc --noEmit && SKIP_ENV_VALIDATION=1 npx vitest run && pnpm eval:search && SKIP_ENV_VALIDATION=1 npx next build`
- Re-check every deletion with `grep -rn "<name>" src tests` at the time it is made. If a reference exists that this plan does not list, stop and record it; do not delete.
- No migration is added or removed. No credentials in source, logs or docs.
- Commits end with the two attribution trailer lines used on this branch (`Co-Authored-By:` and `Claude-Session:`).
- Do not push to `main` except at Checkpoint A and after Task 12. A push to `main` deploys to production.

## Review Focus

1. A resume whose text cannot be extracted: the profile page must show an error, not save empty text silently. (Task 7 test.)
2. A saved internship stored earlier with `source: "Bright Data"`: it must still parse and render after the label leaves the source list. (Task 5 test.)
3. A location typed as "international" or "outside US": it must behave exactly like "worldwide" through the search route. (Task 10 test.)
4. A signed-out person opening an alert email link to `/search?q=…`: they must get the sign-in prompt (402 `paywallReason: 'unauthenticated'`), not an error panel, and no provider request is made. (Task 12 test.)
5. Vercel calling a removed cron path: `vercel.json` must list exactly the two remaining crons in the same commit that deletes the route. (Task 8 check.)

---

### Task 1: Remove unused files and packages

**Files:**
- Delete: `src/components/ui/{alert,avatar,breadcrumb,checkbox,dialog,pagination,popover,progress,radio-group,slider,table,tabs,textarea,tooltip}.tsx`
- Delete: `src/components/custom/{ai-chat,pdf-download-button,section-card,stripe-checkout-button,stripe-pricing-card}.tsx`, `src/lib/ai/use-chat.ts`, `src/lib/stripe-links.ts`
- Modify: `package.json`, `pnpm-lock.yaml`

- [ ] **Step 1:** For each file above, run `grep -rn "<basename without extension>['\"]" src tests` and confirm the only hits are among the files being deleted.
- [ ] **Step 2:** `git rm` the 21 files.
- [ ] **Step 3:** `pnpm remove form-data node-fetch @types/node-fetch @radix-ui/react-avatar @radix-ui/react-checkbox @radix-ui/react-popover @radix-ui/react-progress @radix-ui/react-radio-group @radix-ui/react-slider @radix-ui/react-tabs @radix-ui/react-tooltip`
- [ ] **Step 4:** Run the standard check. Expected: 101 tests pass, eval report unchanged, build succeeds.
- [ ] **Step 5:** Commit: `Remove 21 unused files and 11 unused packages`.

### Task 2: Remove the template example

**Files:**
- Delete: `src/app/(custom)/example/page.tsx`, `src/app/api/example/route.ts`, `src/app/api/example-secure/route.ts`, `src/lib/contracts/example.ts`
- Delete if step 1 shows no other importer: `src/lib/forms.ts`
- Modify: comment in `src/lib/require-auth.ts` that points at `example-secure/route.ts`

- [ ] **Step 1:** `grep -rn "contracts/example\|lib/forms\|example-secure\|'/example'" src tests`. Expected importers: only the files listed above.
- [ ] **Step 2:** Delete the files; reword the `require-auth.ts` comment so it no longer names a deleted file.
- [ ] **Step 3:** Run the standard check. In the build's route table, `/example`, `/api/example` and `/api/example-secure` are absent.
- [ ] **Step 4:** Commit: `Remove template example page and routes`.

### Task 3: Remove the PDF module and the unused Stripe verify route

**Files:**
- Delete: `src/app/api/pdf/document/route.ts`, `src/lib/pdf/client.ts`, `src/lib/pdf/schema.ts`, `src/app/api/stripe-billing/verify/route.ts`
- Modify: `src/lib/stripe-billing/client.ts` (remove `getSubscriptionStatus`, `GetSubscriptionStatusInput` and types only it used), `src/lib/stripe-billing/schema.ts` (remove schemas with no remaining importer), `package.json`

**Interfaces:**
- Produces: `verifyCheckoutSession(input: { sessionId: string })` stays exported unchanged; `src/app/api/payment/poll/route.ts` keeps using it.

- [ ] **Step 1:** `grep -rn "lib/pdf\|pdf-lib\|stripe-billing/verify\|getSubscriptionStatus\|checkoutSessionQuerySchema\|subscriptionStatusResultSchema" src tests` and confirm no importer outside the files above.
- [ ] **Step 2:** Delete and trim as listed; `pnpm remove pdf-lib`.
- [ ] **Step 3:** Run the standard check. `/api/payment/poll` is still in the route table; `/api/pdf/document` and `/api/stripe-billing/verify` are absent.
- [ ] **Step 4:** Commit: `Remove unused PDF module and Stripe verify route`.

### Task 4: Close the open AI chat endpoint

**Files:**
- Delete: `src/app/api/ai/chat/route.ts`, `src/app/api/ai/chat-guarded/route.ts`
- Modify: `src/lib/ai/client.ts` (remove `chat`, `streamChat`, `analyzeImage`, `AnalyzeImageOptions`, the vision `ContentPart` type and `DEFAULT_VISION_MODEL` if unused after removal), `src/lib/ai/schema.ts` (remove `chatRequestSchema`, `ChatRequest`)

**Interfaces:**
- Produces: `generateObject<T>(opts: ChatOptions): Promise<T>`, `AiConfigurationError` and `ChatMessage` stay exported unchanged for `src/app/api/resume/analyze/route.ts`.

- [ ] **Step 1:** `grep -rn "streamChat\|chatRequestSchema\|analyzeImage\|api/ai/chat" src tests`. Expected: only the files above.
- [ ] **Step 2:** Delete and trim. `postChatCompletion` keeps a `stream` parameter only if `generateObject` passes it; otherwise drop the parameter.
- [ ] **Step 3:** Run the standard check. `/api/ai/chat` and `/api/ai/chat-guarded` are absent from the route table; `/api/resume/analyze` is present.
- [ ] **Step 4:** Commit: `Remove unauthenticated AI chat relay`.

### Task 5: Remove Bright Data

**Files:**
- Modify: `src/lib/search/internships.ts` — delete `BrightDataJob`, `BrightDataSerpResponse`, `brightDataApplyUrl`, `mapBrightDataJob`, `brightDataJobResults`, `searchBrightDataGoogleJobs`, `brightDataOrganicResults`, `searchBrightDataSocialWebResults`; delete the `runSource('Bright Data', …)` entry; remove `'Bright Data'` from the `InternshipSource` union and from the two source tables that list it; `searchSocialWebResults` returns the SerpAPI results directly
- Modify: `src/lib/env.ts` (remove `BRIGHTDATA_API_KEY`, `BRIGHTDATA_SERP_ZONE` in both blocks), `.env.example` (remove the 3 Bright Data lines)
- Test: `tests/unit/listing-validation.test.ts` (remove the `mapBrightDataJob` import, binding and its one test), `tests/unit/search-quality.test.ts`

- [ ] **Step 1: Write the test that pins Review Focus 2** in `tests/unit/search-quality.test.ts`:

```ts
it('still accepts a saved job whose source is a retired provider label', async () => {
  const { JobDataSchema } = await import('@/lib/contracts/saved');
  const parsed = JobDataSchema.safeParse({
    title: 'Data Intern', company: 'Acme', location: 'Austin, TX',
    applyUrl: 'https://acme.example/jobs/1', source: 'Bright Data',
  });
  expect(parsed.success).toBe(true);
});
```

  If `JobDataSchema` requires other fields, add the minimum it needs; the assertion stays.
- [ ] **Step 2:** Run it: `SKIP_ENV_VALIDATION=1 npx vitest run tests/unit/search-quality.test.ts`. Expected: PASS already (the schema takes a string). If it fails, stop: removing the label would break stored data.
- [ ] **Step 3:** Make the deletions listed under Files. `grep -n -i "bright" -r src tests .env.example` prints nothing afterwards except the new test.
- [ ] **Step 4:** Run the standard check. Expected: 101 tests (one removed, one added), eval unchanged.
- [ ] **Step 5:** Commit: `Remove Bright Data provider`.

### Task 6: Remove runtime alert-schema setup

**Files:**
- Delete: `src/lib/alerts/ensure-schema.ts`
- Modify: `src/app/api/alerts/route.ts`, `src/app/api/alerts/[id]/route.ts`, `src/app/api/cron/job-alerts/route.ts` (remove the import and every `await ensureJobAlertSchema()` call)
- Test: `tests/unit/job-alerts-cron.test.ts` (remove the `vi.mock('@/lib/alerts/ensure-schema', …)` line)

- [ ] **Step 1:** Confirm each statement in `ensure-schema.ts` has a counterpart in `prisma/migrations/20260707000004…` through `20260708000000…` (table, columns, two back-fills, four indexes). Record any statement without one and stop if there is one.
- [ ] **Step 2:** Delete the file, the three imports and their calls, and the test mock.
- [ ] **Step 3:** `SKIP_ENV_VALIDATION=1 npx vitest run tests/unit/job-alerts-cron.test.ts`. Expected: 5 tests pass without the mock.
- [ ] **Step 4:** Run the standard check.
- [ ] **Step 5:** Commit: `Remove runtime alert schema setup that duplicates migrations`.

### Task 7: Extract resume text without storing the file

**Files:**
- Modify: `src/app/api/upload/route.ts`
- Delete: `src/app/api/upload/extract/route.ts`
- Modify: `src/app/(auth)/profile/profile-island.tsx` (remove the `/api/upload/extract` retry block in `handleResumeFile`)
- Modify: `package.json` (`pnpm remove @vercel/blob`), `.env.example`, `README.md`, `DEPLOYMENT.md` (remove `BLOB_READ_WRITE_TOKEN`)
- Test: create `tests/unit/upload-route.test.ts`

**Interfaces:**
- Produces: `POST /api/upload` (authenticated, multipart `file`) → 200 `{ url: null, text: string, filename: string, size: number, mimeType: string }`; 500 `{ error: 'Could not extract resume text' }` when the parser throws. Validation responses (400) unchanged.

- [ ] **Step 1: Write the failing tests** in `tests/unit/upload-route.test.ts` (`// @vitest-environment node`; mock `@/lib/require-auth` so `requireAuth` resolves, mock `pdf-parse` default export):

```ts
it('returns extracted text and no stored URL', async () => {
  pdfParse.mockResolvedValue({ text: 'Jane Doe resume' });
  const res = await POST(uploadRequest('resume.pdf', 'application/pdf'));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ url: null, text: 'Jane Doe resume', filename: 'resume.pdf' });
});

it('reports a parser failure instead of returning empty text', async () => {
  pdfParse.mockRejectedValue(new Error('bad xref'));
  const res = await POST(uploadRequest('resume.pdf', 'application/pdf'));
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ error: 'Could not extract resume text' });
});

it('never imports the blob client', async () => {
  const source = await readFile('src/app/api/upload/route.ts', 'utf8');
  expect(source).not.toContain('@vercel/blob');
});
```

  `uploadRequest(name, type)` builds a `Request` with a `FormData` body holding a small `File`.
- [ ] **Step 2:** Run: `SKIP_ENV_VALIDATION=1 npx vitest run tests/unit/upload-route.test.ts`. Expected: the third test fails (the route imports `@vercel/blob`); the first two pass or fail depending on the mock — all three must pass after step 3.
- [ ] **Step 3:** In `upload/route.ts`, keep validation and `extractText`; after reading the buffer, extract and return the 200 body above, or the 500 body on error. Remove both Blob branches. Delete the extract route and the profile-page retry.
- [ ] **Step 4:** Run the new test file (3 pass), then the standard check.
- [ ] **Step 5:** Commit: `Extract resume text without storing a public copy`.

### Task 8: Remove the weekly digest

**Files:**
- Delete: `src/app/api/cron/weekly-digest/route.ts`
- Modify: `vercel.json` (remove the `/api/cron/weekly-digest` entry), `DEPLOYMENT.md` (remove its line)

- [ ] **Step 1:** Delete the route and the cron entry in the same change.
- [ ] **Step 2:** `node -e "const c=require('./vercel.json').crons.map(x=>x.path);console.log(c)"`. Expected: `[ '/api/cron/application-reminders', '/api/cron/job-alerts' ]`.
- [ ] **Step 3:** Run the standard check.
- [ ] **Step 4:** Commit: `Remove weekly digest cron that sends nothing`.

### Task 9: Delete dead exports

**Files:**
- Modify: `src/lib/search/internships.ts` (delete `searchInternships`, `isUnverifiedLocation`), `src/lib/email/templates.ts` (delete `welcomeEmail`, `notificationEmail`), `src/lib/contracts/search.ts` and `src/lib/contracts/subscription.ts` (delete `PaywallResponseSchema` and `PaywallResponse`)

- [ ] **Step 1:** `grep -rnw "searchInternships\|isUnverifiedLocation\|welcomeEmail\|notificationEmail\|PaywallResponseSchema\|PaywallResponse" src tests`. Expected: definitions only.
- [ ] **Step 2:** Delete them.
- [ ] **Step 3:** Run the standard check.
- [ ] **Step 4:** Commit: `Delete dead exports`.

### Task 10: Merge the small duplicates

**Files:**
- Modify: `src/lib/email/templates.ts`, `src/lib/cron.ts`, `src/app/api/cron/application-reminders/route.ts`, `src/app/api/search/route.ts`, `src/lib/search/internships.ts`
- Test: `tests/unit/search-quality.test.ts`

**Interfaces:**
- Produces: `escapeHtml(value: unknown): string` exported only from `src/lib/email/templates.ts` (same five replacements as today: `& < > " '`).
- Produces: `export function isWorldwideLocationFilter(filter?: string | null): boolean` from `internships.ts` (existing function, now exported).
- Produces: `interface ScoringContext { options: SearchOptions; query: string; queryTerms: string[]; profileSignals: ProfileSignal[]; profileLocations: string[]; modalityPreference?: InternshipSearchResult['modality'] | null }` and `scoreAndFilterResults(raw: InternshipSearchResult[], context: ScoringContext): ScoredInternshipSearchResult[]`.
- Produces: `workdayJson<T>(url: string, request?: { body?: unknown; cookie?: string; referer?: string }): Promise<T | null>` replacing `getWorkdayJson` and `postWorkdayJson` (POST when `body` is given).

- [ ] **Step 1: Write the failing test** for Review Focus 3:

```ts
it('treats "international" and "outside US" like "worldwide"', () => {
  const raw = [
    listing({ title: 'Software Engineer Intern', location: 'Toronto, ON, Canada' }),
    listing({ title: 'Software Engineer Intern', location: 'Austin, TX' }),
  ];
  const ids = (location: string) =>
    __testing.filterLikeSearch(raw, { query: 'software engineering', location }).map((r) => r.id);
  expect(ids('international')).toEqual(ids('worldwide'));
  expect(ids('outside US')).toEqual(ids('worldwide'));
  expect(isWorldwideLocationFilter('International')).toBe(true);
});
```

  Use the file's existing listing factory. The last assertion fails until the function is exported.
- [ ] **Step 2:** Run it; expected: FAIL on the import of `isWorldwideLocationFilter`. If either `ids` equality fails, stop: the library does not already treat those words alike and the route change would alter behavior.
- [ ] **Step 3:** Export the function. In `api/search/route.ts`, delete `WORLDWIDE_LOCATION_VALUES` and the local `isWorldwideLocation`, and use the imported function.
- [ ] **Step 4:** Move the single `escapeHtml` to `templates.ts` with the `unknown` parameter; delete the copy in `lib/cron.ts`; point `application-reminders/route.ts` at it.
- [ ] **Step 5:** Replace the two Workday helpers with `workdayJson`; change `scoreAndFilterResults` to take `ScoringContext` and update its 4 call sites and the 2 `__testing` wrappers; replace `matchHaystackCache` and `matchHaystack` with `const matchHaystack = memoizeString(normalizeForMatch, 4000)`.
- [ ] **Step 6:** Run the new test (PASS), `tests/unit/search-performance.test.ts` (scoring 5,000 listings still under 2,500 ms), then the standard check.
- [ ] **Step 7:** Commit: `Merge duplicated helpers in search and email code`.

### Task 11: Housekeeping

**Files:**
- Modify: `README.md`, `DEPLOYMENT.md`, `.env.example` (add `JSEARCH_API_KEY`; list each search key with the source it feeds), `biome.json` (exclude `tests/eval/fixtures` and `tests/eval/latest-report.json`), `.github/workflows/ci.yml` (add a `Lint` step running `pnpm lint` after `Typecheck`), `src/app/(setup)/page.tsx` (rename `SetupPlaceholder` to `HomePage`; reword the header comment)
- Modify: every file whose header contains `Drift = commit rejected` — replace that sentence with `No drift check runs in this repository.`
- Create: `knip.json` with `entry` covering `src/app/**/{page,layout,route,error,global-error,not-found,manifest,robots,sitemap,opengraph-image}.{ts,tsx}`, `proxy.ts`, `tests/**/*.{test,eval}.ts`; add script `"audit:unused": "pnpm dlx knip@5"` to `package.json`
- Modify: `CLAUDE-CHANGELOG.md` (add a "Cleanup, 2026-12-15" section listing Tasks 1–11 with commit ids and the rollback line)

- [ ] **Step 1:** `npx biome check --write` then `npx biome check`. Expected: `Found 0 errors` (warnings may remain).
- [ ] **Step 2:** Make the remaining edits listed under Files.
- [ ] **Step 3:** `pnpm dlx knip@5 --no-exit-code`. Expected: `Unused files` section absent; record the remaining unused-export count in the changelog.
- [ ] **Step 4:** Run the standard check plus `pnpm lint` (exit code 0).
- [ ] **Step 5:** Commit: `Update docs, lint config and CI for the cleaned-up tree`.

### Checkpoint A: deploy Tasks 1–11

- [ ] `git diff --stat 221a24a..HEAD | tail -1` — record lines removed.
- [ ] Fast-forward `main` (`git push origin HEAD:main`), wait for the Vercel production deployment and the CI `verify` check to succeed.
- [ ] From the owner's browser, unauthenticated: `/health` 200; `/api/search?q=data+analytics` 200 with results and no failed sources; `/example`, `/api/example`, `/api/ai/chat` (POST), `/api/pdf/document` (POST), `/api/cron/weekly-digest`, `/api/upload/extract` (POST) all 404; diagnostics list no Bright Data source.
- [ ] Ask the owner to confirm by hand: sign in, run a search, upload a PDF resume on the profile page.

### Task 12: Require sign-in to search (ships last)

Do not start until the search-improvement plan has been verified on production.

**Files:**
- Modify: `src/app/api/search/route.ts`
- Test: create `tests/unit/search-route.test.ts`

**Interfaces:**
- Produces: `GET /api/search` with no session → 402 `{ paywallReason: 'unauthenticated' }`, before any quota read or provider call. Signed-in behavior unchanged.

- [ ] **Step 1: Write the failing tests** (`// @vitest-environment node`; mock `@/lib/require-auth` `getSessionUser`, `@/lib/db` `prisma`, and `@/lib/search/internships` `searchInternshipsDetailed`):

```ts
it('asks a signed-out visitor to sign in without searching', async () => {
  getSessionUser.mockResolvedValue(null);
  const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
  expect(res.status).toBe(402);
  expect(await res.json()).toEqual({ paywallReason: 'unauthenticated' });
  expect(searchInternshipsDetailed).not.toHaveBeenCalled();
});

it('still serves a signed-in free user under the daily limit and counts the search', async () => {
  getSessionUser.mockResolvedValue({ id: 'u1' });
  prisma.userSubscription.findUnique.mockResolvedValue(null);
  prisma.searchQuota.findUnique.mockResolvedValue({ count: 2 });
  searchInternshipsDetailed.mockResolvedValue({ results: [job], diagnostics: okDiagnostics, interpretation: {} });
  const res = await GET(new Request('https://internai.dev/api/search?q=data+analytics'));
  expect(res.status).toBe(200);
  expect(prisma.searchQuota.upsert).toHaveBeenCalledTimes(1);
});

it('keeps the 400 for a request with no query', async () => {
  getSessionUser.mockResolvedValue(null);
  const res = await GET(new Request('https://internai.dev/api/search'));
  expect(res.status).toBe(400);
});
```

- [ ] **Step 2:** Run: `SKIP_ENV_VALIDATION=1 npx vitest run tests/unit/search-route.test.ts`. Expected: the first test FAILS with status 200.
- [ ] **Step 3:** In `route.ts`, after the 400 check and `getSessionUser()`, return the 402 body when there is no user; simplify the now-unconditional `if (user)` blocks.
- [ ] **Step 4:** Run the new tests (3 pass), then the standard check.
- [ ] **Step 5:** Confirm `search-island.tsx` maps a 402 with `paywallReason: 'unauthenticated'` to its "Sign in to search internships" state (read the handler near the `reason === 'unauthenticated'` check; no code change expected).
- [ ] **Step 6:** Commit: `Require sign-in to search`. Push to `main`; verify from the owner's browser that unauthenticated `/api/search?q=data+analytics` returns 402 and the search page shows the sign-in prompt. Update `CLAUDE-CHANGELOG.md` and project memory: live search can no longer be tested unauthenticated.
