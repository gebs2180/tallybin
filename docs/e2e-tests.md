# End-to-end tests

How the browser tests work and how to add one.
The rules that always apply are in [AGENTS.md](../AGENTS.md). If this file contradicts it, AGENTS.md wins: report it.

## How they run

`npm run e2e` (`npm.cmd run e2e` on Windows) runs the critical journeys in Chromium with Playwright, at phone width
(375 px), plus one desktop run of the first sign-in and worst-case. One command: it builds the app, starts it on port 5182 with a
fresh local D1 under `.e2e/`, and stops everything at the end. It needs no login, no `.dev.vars`, no network and no
other service. CI runs it as the `e2e` job. Once per computer, download the browser first:
`npx playwright install chromium`.

**Don't change an end-to-end test to make it pass; ask the main session.** A failing journey means the app no longer
does what a user was promised, until the main session says the promise changed.

The app runs as early-access users get it: sign-up by invite, checkout off, the early-access banner on. Those three
switches are read from the preview environment in `wrangler.jsonc`, so changing one there changes the run.
`e2e/journeys/checkout-off.spec.ts` fails if checkout is turned on.

Journeys are in `e2e/journeys/`: first-sign-in (invite, email confirmation, the sample client),
confirm-elsewhere (the confirmation link in another browser), invite, sign-in, first-use (what a
first-time organizer is told, and what the purchase form resets), ledger (clients, purchases, returned,
invoiced, totals), sample, cards, export, delete-account, isolation, checkout-off, worst-case and paid-year (after
`PAID_FROM`, on its own app server: `PAID_FROM` is empty for all the others). The harness is `e2e/fixtures.ts` and `e2e/harness/`, the same as the template's; `e2e/ledger.ts` seeds
ledger rows.

- **Nothing leaves the computer.** The build uses a test-only Worker entry (`e2e/harness/worker.ts`, through
  `vite.e2e.config.ts`) that sends the Worker's calls to Stripe, Turnstile and mail to a local stand-in
  (`e2e/harness/fakes.ts`) and refuses every other host. It works only when `APP_ENV` is `local` and the stand-in is on
  this computer; `test/workers/e2e-harness.test.ts` and `test/node/e2e-harness.test.ts` hold that, and that no deploy
  can include it. In the browser, Playwright answers the Turnstile script and fails the test if a page tries any
  other outside address. App code is unchanged: no test-only route or switch.
- **Seeding.** Every test makes its own account through the real sign-up endpoint (with a seed invite code) and the
  captured confirmation email (`accounts.create`, `accounts.createSignedIn`), with a random email, so tests run in
  parallel and share nothing. Each test also sends its own client address, so sign-in rate limits never cross tests.
  A new account starts with the sample client; `seedMapleStreet(page)` in `e2e/ledger.ts` replaces it with one client
  and three purchases, posted to the same endpoints the forms use. The only shared rows are the owner account
  (`accounts.signInAsAdmin`) and the seed invite code, both inserted before the server starts
  (`e2e/harness/start.ts`).
- **Email.** `mail.waitFor(address, subject)` reads what the app sent from the local capture; `mail.linkIn(email)` is
  its link.
- **Stripe.** Checkout is off, so no journey pays. The stand-in and the fake Checkout page are in place for when it
  is turned on (the template's checkout journey shows how).
- **Turnstile.** Cloudflare's published always-pass test keys, set only for this run.
- **The database.** `queryDb(app, "select …")` reads the run's local D1, for a fact no page shows. Reads only.
- **Days.** The browser runs in UTC, like the server. `today()`, `addDays()` and `shownDay()` in `e2e/ledger.ts` give
  the days as the pages show them.

To add a journey:

1. Write what the user sees at each point (headings, messages, amounts) and get the list agreed.
2. Add `e2e/journeys/<name>.spec.ts`. Import `test` and `expect` from `e2e/fixtures.ts`, never from
   `@playwright/test`. One `test.step` per thing the user does, named so a failure reads as a sentence, and a message
   on any `expect` whose locator doesn't explain itself.
3. Find elements as a user does: `getByRole`, `getByLabel`, `getByText`. Never a CSS class or a test id. Never a
   fixed wait: assert what should appear and let Playwright wait for it.
4. Run it (`npx playwright test <name>` after one `npm run e2e` has built the app), then break the app on purpose
   (comment out the line the journey depends on), run `npm run e2e`, and check the failure names the step and what
   was expected. Put the break in the PR body and revert it.
5. A new outside service needs a stand-in in `e2e/harness/fakes.ts` and its host in `e2e/harness/outbound.ts`.

**Worst-case data.** `worst-case.spec.ts` fills the client list, a client's purchases, a purchase's edit page, To
return, Your cards and the account page with hard but plausible values (a long unbroken address, right-to-left and
emoji names, long compounds and URLs, $0 and $100,000: `e2e/harness/worst-case.ts`, taken from
[docs/worst-case-values.md](worst-case-values.md), copied from gstack under MIT) and looks at each list empty,
with one row and with many. `findOverflow(page)` names what sticks out at 375 px; a new main screen gets a step there.

No retries are configured: a test that fails once has failed. On failure the trace is in `.e2e/results/`
(`npx playwright show-trace <path>`), and the server's log is `.e2e/invite.log`.
