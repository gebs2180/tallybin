# Review guide

How `/code-review` judges a change in `gebs2180/tallybin` (public), a landing page for professional organizers that
will grow into a per-client ledger. Decided by Zach, 2026-12-17.

## Always Important

- One account sees or changes another's data: a D1 query or write on per-user rows (`note`, `purchase`, and every
  client or ledger table to come) without `eq(table.userId, user.id)`, or an id from the request used without it.
- Auth or session bypass: a protected loader or action without `requireUser` / `requireAdmin`, a route missing from
  `test/workers/auth-guards.test.ts`, a redirect not through `safeRedirectPath`, `auth.api.*` for user sign-in.
- Waitlist data leaks: an address or `TRACKING_QUESTION` answer outside `/admin` and its CSV, the CSV losing its
  formula defusing, or the home page's privacy note no longer matching what the code stores.
- Email to the wrong person or without consent: mail not through `getMailer`, a recipient taken from the request,
  waitlist addresses mailed what they didn't ask for, or an address in logs, alerts or Sentry.
- Stripe state wrong (webhook signature, `stripe_event`, `hasPaidPurchase`, `metadata.appUrl`, a live-key path), a
  migration that loses data or a `-- migration-guard` reason that doesn't hold, or any key in the repo.

## How to report

- Every claim needs a file and line (no line, no finding). Flag the pattern: list every place it occurs.
- Skip `package-lock.json`, generated files (`migrations/meta/`, `app/db/auth-schema.ts`, `worker-configuration.d.ts`)
  and what CI already checks (typecheck, lint, Prettier, tests, build, migration guard).
- Style, naming and wording are Nits. Report five at most; drop the rest.

<!-- owner-paths live check: do not merge -->
