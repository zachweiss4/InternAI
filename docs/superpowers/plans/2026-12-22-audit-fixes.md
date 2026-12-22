# Audit fixes (December 22, 2026)

**Goal:** Fix the problems found in the December 22 audit, each with a failing test first, and ship them to production.

**Base:** main at 5ddb0fc. **Branch:** `claude/audit-fixes`. A push to `main` deploys.

**Standard check:** `tsc --noEmit`, `vitest run`, `pnpm lint`, `pnpm eval:search`, `next build`, all with `SKIP_ENV_VALIDATION=1`, plus a local run against Postgres for sign-in, billing and the crons.

## Constraints

- Never show a listing, employer, location, date or salary the source did not state.
- Migrations only add nullable columns; code must work before and after they run.
- No automatic change to an existing customer's Stripe subscription unless that customer asks for it in the app.
- The alert cron never uses `groupLocations`, `widen` or `useCache`.
- Warm search time stays within 1 s of the current baseline.

## Tasks

1. **Alerts.** A cadence that tolerates the cron's drift; mark only shown jobs as sent and say how many more there are; remove sent jobs before the limit and take turns between searches; skip jobs the person already marked as applied; load the SimplifyJobs list before the first search; cap searches per alert; log failures.
2. **Reminders.** One combined email per person, once per application (`JobApplication.reminderSentAt`).
3. **Search filters.** Years inside requisition IDs do not make a listing old; a listing whose stated term is still ahead is not dropped at 180 days; season words match whole words, with the stated term first; city and state names are found without "in".
4. **coawp source.** Read `listings.json` (CC BY 4.0, credited with a link), same loader as SimplifyJobs.
5. **Billing.** Cancel in Stripe, not only in our table; paid access follows the real period end; a checkout session only counts for the person who started it and while its subscription is live; changing plan ends the old subscription.
6. **Accounts.** Trust only our own origins; password reset by email; signed-out people see the sign-in prompt on My Applications; crons fail closed in production; promo codes use a secure random source.
7. **Applications.** Match "Applied" by posting link as well as ID.
8. **Dependencies.** next, better-auth, mammoth and the other flagged packages.

## Not in this plan

- Stripe webhook: needs an endpoint and signing secret that only the owner can add.
- The two Premium features on the pricing page that do not exist: Joe chose on December 22 to leave the page as it is.
