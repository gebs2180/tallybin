# Review guide

How `/code-review` judges a change in `gebs2180/tallybin` (public), a landing page for professional organizers that
will grow into a per-client ledger. Decided by Zach, 2026-12-17.

## Always Important

- One account sees or changes another's data: a D1 query or write on per-user rows (`note`, `purchase`, and every
  client or ledger table to come) without `eq(table.userId, user.id)`, or an id from the request used without it.
  - The list, detail and download (export) routes of one resource are each checked on their own.
  - Ownership still holds after a role or membership change, not only when the row was created.
- Auth or session bypass: a protected loader or action without `requireUser` / `requireAdmin`, a route missing from
  `test/workers/auth-guards.test.ts`, a redirect not through `safeRedirectPath`, `auth.api.*` for user sign-in.
  - An error page or error response past a guard shows nothing the guard would have hidden.
- Waitlist data leaks: an address or `TRACKING_QUESTION` answer outside `/admin` and its CSV, the CSV losing its
  formula defusing, or the home page's privacy note no longer matching what the code stores.
- Email to the wrong person or without consent: mail not through `getMailer`, a recipient taken from the request,
  waitlist addresses mailed what they didn't ask for, or an address in logs, alerts or Sentry.
- Stripe state wrong (webhook signature, `stripe_event`, `hasPaidPurchase`, `metadata.appUrl`, a live-key path), a
  migration that loses data or a `-- migration-guard` reason that doesn't hold, or any key in the repo.

## Changes to the checks

- An edit that removes or skips a test, loosens an assertion, lengthens a timeout, changes a threshold or retry count,
  updates a snapshot, adds a lint or type suppression comment, or changes a CI step is always a finding. Report each
  on its own line, with its reason, before any other result. The session that made the edit doesn't decide whether
  it is acceptable; the main session does.

## Read past the diff

- A change that adds or renames a status, a role or an accepted value: read every place that consumes it, code
  outside the diff included, and name the places checked.
- A record with states (a client purchase, a Stripe purchase, an invite): check every action against every state. A
  state that an action was never tested in is a finding.

## How to report

- Every claim needs a file and line (no line, no finding). Flag the pattern: list every place it occurs.
- Skip `package-lock.json`, generated files (`migrations/meta/`, `app/db/auth-schema.ts`, `worker-configuration.d.ts`)
  and what CI already checks (typecheck, lint, Prettier, tests, build, migration guard).
- Style, naming and wording are Nits. Report five at most; drop the rest.
- A review with no findings is a valid result: say so.
