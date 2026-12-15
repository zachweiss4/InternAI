# Codebase cleanup — design

Date: 2026-12-15. Source: the simplification audit of commit `221a24a`
(https://claude.ai/artifact/YNQG8HECsc3cSDQu3D4FoK). Approved by the owner in the
project thread on 2026-12-15 ("that is good continue").

## Intent

Remove code nothing uses, code for services that are switched off, and work done
in two places, so the app is smaller and the search file is easier to change.
Close three gaps the audit found along the way: an open AI relay, unlimited
anonymous search, and a public copy of every uploaded resume.

## Goals

- Delete about 2,400 lines and 12 packages without changing any feature the app uses.
- Every step is one small commit that passes typecheck, unit tests, the offline
  search evaluation (numbers unchanged) and a production build.
- Apply the four behavior changes the owner approved (below).

## Non-goals

- Splitting `internships.ts` into modules (separate change, after this one).
- Rebuilding the weekly digest on the search engine.
- Removing Adzuna or TheirStack from search; rewriting tests to drop test-only exports.
- Touching themes, animation files or the small UI clones.

## Anti-goals

- Any change to search results. `pnpm eval:search` numbers must be identical before and after.
- Removing something that only looks unused. Each deletion is re-checked with
  `grep` at the time it is made, not taken from the audit on trust.
- Dropping production data. No migration is added or removed.

## Constraints

- Pushes to `main` deploy to production. Work happens on `claude/cleanup-and-search`;
  `main` is fast-forwarded only at verified checkpoints.
- internai.dev can only be tested from the owner's browser, unauthenticated.
- Vercel environment variables and the production database are not reachable from
  the build container. `prisma migrate status` against production cannot be run
  here; the proof that migrations are applied is that `vercel-build` runs
  `prisma migrate deploy` and every production deploy since 2026-12-14 succeeded.
- No credentials in source, logs or docs.

## Approaches considered

1. **Ordered small commits, deletion first (chosen).** Follow the audit's order:
   unused files and packages, template leftovers, Bright Data, runtime schema
   setup, second extraction route, dead exports, small merges, housekeeping, then
   the behavior changes as their own commits. Each commit is independently
   revertible and independently verified.
2. **One cleanup commit.** Fewer checks to run, but a single revert undoes
   everything and a regression cannot be bisected.
3. **Cleanup and file split together.** Fewest total commits, but the split is a
   multi-thousand-line move that would hide the deletions in review.

The owner approved approach 1 as proposed.

## Decisions made by the owner

- `/api/ai/chat`: delete it, `/api/ai/chat-guarded`, `ai-chat.tsx`, `use-chat.ts`,
  and `chat`, `streamChat`, `analyzeImage` in `lib/ai/client.ts`. Resume analysis
  (`generateObject`) is untouched.
- Anonymous search: require sign-in. `/api/search` returns 402 with
  `paywallReason: 'unauthenticated'` when there is no session; the page already
  renders that state.
- Weekly digest: remove the route and its `vercel.json` cron entry.
- Resume storage: stop uploading to Vercel Blob; `/api/upload` extracts text from
  the request and returns `url: null`. Remove `@vercel/blob`.

## Left to the builder

- Exact wording of renamed identifiers and reworded template headers.
- Whether `escapeHtml` lives in `lib/email/templates.ts` or a small shared module.
- The shape of the `scoreAndFilterResults` options object.
- Adding a `knip.json` so the unused-code check can be re-run.

## Verification

Per commit: `pnpm typecheck`, `pnpm test`, `pnpm eval:search` (report unchanged),
`next build`. After deploy: search still returns results for a signed-in session
is not testable from here, so the production check is: unauthenticated
`/api/search` returns 402; `/example`, `/api/ai/chat`, `/api/pdf/document` return
404; `/api/cron/weekly-digest` returns 404; `/health` returns 200. The owner
confirms a signed-in search and a resume upload by hand.
