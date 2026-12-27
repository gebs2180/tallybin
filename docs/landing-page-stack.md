# Landing page, access and admin

The waitlist, access modes, early access, `/admin` and usage counts.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

## Landing page phase

The landing page and early-access list test demand among professional organizers; the first version ([the
ledger](ledger.md)) is open to invited accounts on preview. The test
plan is `docs/tests/2026-12-organizer-ledger-test-plan.md` in `gebs2180/autonomy`. No ads; Zach sends every note.

- `/` (`app/routes/home.tsx`) is the landing page. The waitlist is saved by `app/lib/waitlist.server.ts`: honeypot,
  validation, D1 rate limits and, when configured, Cloudflare Turnstile.
- Page views: `workers/handler.ts` counts them by UTC day and `utm_source` (`app/lib/traffic.ts`: `ads`, the
  tracked-link channels `direct-note`, `host`, `group`, `intro` and `social`, then `none` and `other`), without
  cookies. No third-party analytics. The column is plain text, so adding a source needs no migration.
- `/admin` and `/admin/waitlist.csv`: signed in, confirmed address listed in the `ADMIN_EMAILS` secret
  (`requireAdmin` in every loader and action). The account comes from `npm run admin:create` (Zach):
  sign-up makes none for such an address, and answers as it does for an address that already has an account.
- `ACCESS_MODE` in `wrangler.jsonc` (every environment) is who may create an account: `"closed"` (sign-up answers
  404, page and API; the default here), `"invite"` (a code made in `/admin`) or `"open"` (anyone). It replaced
  `PUBLIC_SIGNUP`, which `parseConfig` now refuses. Invite codes (`app/lib/invites.server.ts`, table `invite`) are
  checked inside Better Auth: `hooks.before` on `/sign-up/email` refuses a bad code before the email lookup and
  `databaseHooks.user.create.before` claims one use atomically. Codes are 26 characters, stored as a SHA-256 hash,
  single- or multi-use (1 to 100), expire (1 to 90 days) and are revocable; the link (`/sign-up?invite=<code>`) is
  shown once. "Create account" links show only while `"open"`; existing accounts sign in in every mode. Every new
  account gets a welcome email once its address is confirmed. Which mode Bowerkeep uses is Zach's call.
- Early access (Zach, 2026-12-18, autonomy PR #155): free, invite-only accounts on preview, not a launch. Preview sets
  `ACCESS_MODE` `"invite"` and `EARLY_ACCESS_BANNER` `"true"` (a site-wide notice that accounts are free early
  access, `EarlyAccessBanner` in `app/components/site-notices.tsx`); local and production stay `"closed"` with the
  banner off. Invite codes stay out of logs (path only, never the query string) and out of `Referer` headers
  (`/sign-up` sends `no-referrer`); `test/workers/early-access.test.tsx` holds both. `/admin` shows each new link
  once, with a copy button: only the code's hash is stored.
- `/admin` also shows usage counts, the pass mark's instrument (`usageCounts`, `app/lib/usage.server.ts`): accounts,
  confirmed accounts, accounts active today and in the last 7 and 30 days, accounts by active days (0, 1, 2–4, 5–9,
  10+), and rows and accounts-with-rows per table in `USER_OWNED_TABLES`. Counts only: no emails, names, row content
  or per-user figures. An active day is a UTC day on which an account loaded a page signed in (`getOptionalUser` →
  `noteActiveDay`, `app/lib/activity.server.ts`): one `user_activity` row per user with the count and the last day
  counted, written in the background at most once per user per day per isolate. It is in the account export, deleted
  with the account, and named in the privacy copy.
- Switched off, not deleted: `CHECKOUT_ENABLED` in `wrangler.jsonc`. The MVP sets it to `"true"`. Tests run with it
  on and `ACCESS_MODE` `"open"` (`vitest.config.ts`); `test/workers/access-mode.test.ts` and
  `test/workers/landing.test.ts` change the mode.
- The privacy note on the home page promises what the code stores. Change them together.
- The "who runs this" line under the form (`app/components/who-runs-this.tsx`) stays on every test page.
- The form asks one question (`TRACKING_QUESTION` in `app/lib/waitlist.ts`), in the same words as the outreach note.
  Answers are personal data in the waitlist table; the CSV exports them as `tracking_answer`.
