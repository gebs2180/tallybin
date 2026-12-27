# The ledger

What the first version does and where its code is.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

## The ledger (first version)

The one job: an organizer logs what she buys for each client, ticks what the client kept, and sees what goes back and
what the client owes. Scope is the app-first review (`gebs2180/autonomy`, `docs/reviews/2026-12-14-app-first-plan.md`,
section 3, "Tallybin", the app's name then).

- Tables (`app/db/schema.ts`): `client` (label, project, `archived_at`), `card` (a typed label) and `client_purchase`
  (item, store, `cost_cents`, card, `bought_on`, status `undecided` / `kept` / `to_return` / `returned`, `return_by`,
  `returned_on`, `invoiced_on`). All three are in `USER_OWNED_TABLES`. Dates are calendar days (`YYYY-MM-DD`).
- Reads and writes: `app/lib/ledger.server.ts`, always through `ownedBy`. A client or card named by a form is looked
  up through it before a purchase points at it (`addPurchase`, `updatePurchase`, `cardIdFor`). Shared rules (card
  label, cost, dates, invoice text): `app/lib/ledger.ts`.
- Pages: `/dashboard` (clients, the to-return count, new client), `/clients/:clientId` (purchases by day, quick
  status, "Still to return", "Client owes you for product" with "Copy for invoice" and "Mark as invoiced", edit,
  archive, delete), `/clients/:clientId/purchases/new`, `/purchases/:purchaseId` (edit, move, delete), `/to-return`
  (every client, soonest return-by day first) and `/cards` (rename, delete).
- Card labels refuse more than four digits in a row, counting digits split by spaces, dashes or dots
  (`hasLongDigitRun`).
- "Today" for "returned on" and "invoiced on" is the device's day, sent with the form and accepted within a day of
  UTC's (`localToday`).
- Sample data (`app/lib/sample-data.server.ts`): one client with six purchases and two cards, added when an
  account's address is confirmed (`onConfirmed` in `auth-config.server.ts`), never to an account that
  has clients. Rows carry `sample = true`; the admin counts leave them out, and "Clear sample data" (dashboard
  action `clear-sample`) removes them, keeping a sample client or card that a real purchase uses.
- Feedback (`/feedback`, table `feedback`): saved, and emailed to `ADMIN_EMAILS` with the sender's address through
  `getMailer`; ten a day per account.
- `/privacy` lists everything an account stores and `/terms` is the short early-access terms. Both promise what the
  code does: change them with the schema, together with the home page's privacy note.
- `/admin` adds the pass mark's count: accounts that logged a real (not sample) purchase within 14 days of being
  created (`realPurchaseWithin14Days`, `app/lib/usage.server.ts`).
