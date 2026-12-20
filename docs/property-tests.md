# Property tests

Example tests check the cases someone thought of. Property tests state a rule and let
[fast-check](https://fast-check.dev) generate the cases: users, rows, events, orders and repeats. They run with
`npm test`, in CI and locally, and take a few seconds.

## What is covered

| File                                          | Invariants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/workers/webhook.property.test.ts`       | **Stripe webhook**, through the route with signed payloads, against the local D1 database. For any Checkout Sessions with lifecycles Stripe can produce (paid; delayed then paid, failed or still pending; expired; then partial refunds, a full refund, won and lost disputes on the paid ones): (1) delivering every event 1 to 3 times, in any order, stores the same purchases as delivering each once, and each repeat is answered as a duplicate; (2) in any order, each purchase ends in its lifecycle's status, with the session's amount unchanged and never negative, and only `paid` unlocks the product; (3) another app's events on the same Stripe account (`metadata.appUrl` another app's or missing, or an unknown PaymentIntent) change nothing.                                                                                                                                                                                                                                                    |
| `test/workers/owner-scoping.property.test.ts` | **`ownedBy`**, for every table in `USER_OWNED_TABLES`, with rows generated from each table's columns. For any users, rows and calls: (1) every read returns exactly the caller's rows, whatever condition is added: none, one naming another user's row, or raw SQL with an OR in it; (2) every update and delete leaves every other user's rows, in every table, reading the same before and after; a `userId` in the values never moves a row; an insert is always the caller's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `test/workers/ledger.property.test.ts`        | **Ledger totals**, in integer cents, through the routes against the local D1 database. For any sequence of what an organizer can do (add, edit, move or delete a purchase; change its status; "Returned" on the to-return list; mark as invoiced; put back): (1) what each client owes on the client list equals the sum of the kept, not yet invoiced purchases on the client's page, the to-return list is exactly the purchases to return, and both match a plain model of the rules below; (2) no total is negative, and a cost that isn't plain dollars and cents is refused; (3) marking invoiced or returned and then undoing it restores every total; (4) "Mark as invoiced" marks the same purchases in one call as in several, with more ids than fit one D1 statement; (5) the account's CSV export, read back with a standard CSV parser, has each cost to the cent. Also: any amount typed as dollars and cents reads as exactly that many cents, and the edit form's text reads back to the same cents. |
| `test/node/csv.property.test.ts`              | **CSV export**: no exported cell starts a spreadsheet formula, and a file parses back to its cells with a standard CSV parser.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Rules the webhook property takes from the code, as expected values:

- A fully refunded payment ends `refunded`; a lost dispute ends `charged_back`. When both arrive, the first one
  delivered is recorded and the purchase doesn't change again.
- A partial refund or a won dispute leaves the purchase `paid`.
- A refund, partial or full, never changes `amount_total`: a $50.00 purchase refunded in full still reads $50.00,
  with status `refunded`.

Rules the ledger property takes from the code and the landing page ("tick what the client kept", "what each client
owes you for product, item by item"), as expected values:

- A purchase is one amount with one status: undecided, kept, to return or returned. There is no partial return. To
  return part of a purchase, log it as two purchases.
- A $100.00 purchase marked kept shows $100.00 owed. Undecided, to return or returned, it shows $0.00 owed.
- A client with a $100.00 kept purchase and a $40.00 one to return owes $100.00, and the to-return list shows
  $40.00.
- "Mark as invoiced" on that client: owes $0.00. "Put back" on the $100.00 purchase: owes $100.00 again.
- A status change never changes whether a purchase was invoiced: kept and invoiced, then returned, then kept again,
  it is still invoiced and still off what the client owes.
- Editing an invoiced purchase's cost keeps it invoiced; what the client owes doesn't change.
- "Returned" on the to-return list takes exactly that purchase's cost off the list's total.
- Typed costs are exact: "89.94", "$89.94" and "1,299" are 8994, 8994 and 129900 cents. "-5.00", "12.345" and "1e3"
  are refused.

Not covered: two deliveries of one event processed at the same moment (the tests deliver one at a time).

## Seeds: the same cases every run

Every property test runs from one fixed seed (`FIXED_SEED` in `test/node/property-seed.ts`), in CI and locally, so
a run is deterministic and a red build reproduces on a laptop. Each test passes `propertyRun(<cases>)` to
`fc.assert`; the ones that use the database also pass `PROPERTY_TIMEOUT_MS` to `it`. Workers tests import both
from `test/workers/property.ts`; Node tests build `propertyRun` with `propertyRunFrom(process.env)`.

## Reproducing a failure

A failing property prints its seed, the path to the smallest failing case it found, and the case:

```
Error: Property failed after 4 cases (seed 20261219, path "3:0:0:0:1:1").
Replay: FAST_CHECK_SEED=20261219 FAST_CHECK_PATH=3:0:0:0:1:1 npx vitest run <this test file> -t "<this test>"
Counterexample: [...]
Cause: call 0: delete on note, condition none: another user's rows: expected ... to deeply equal ...
```

Shrinking stops after 60 seconds (`PROPERTY_TIME_LIMIT_MS`), so a case that is slow to shrink is reported as far as
it got, not lost to the test's timeout.

Run only that case again by passing both values back, with `-t` naming the failing test (the path belongs to one
property, so don't apply it to the others in the file):

```
FAST_CHECK_SEED=20261219 FAST_CHECK_PATH=3:0:0:0:1:1 npx vitest run test/workers/owner-scoping.property.test.ts -t "reads only"
```

In PowerShell:

```
$env:FAST_CHECK_SEED = "20261219"; $env:FAST_CHECK_PATH = "3:0:0:0:1:1"; npx.cmd vitest run test/workers/owner-scoping.property.test.ts -t "reads only"; Remove-Item Env:FAST_CHECK_SEED, Env:FAST_CHECK_PATH
```

Then follow the bug-fix rule: write an example test from the counterexample that fails, fix the code, and keep the
example test.

`FAST_CHECK_SEED=random` runs from a new seed, named in the report if a property fails: use it now and then to look
for cases the fixed seed doesn't reach. Don't change `FIXED_SEED` to make a failure go away.

## Adding one

- Name it `test/workers/<subject>.property.test.ts`, and say at the top which invariants it holds.
- Storage is shared by the whole file and cases run one after another: give each case its own ids, or clear the
  tables it uses at the start of each case.
- Break the code on purpose once and watch the property fail, then put the code back. Say in the PR which break
  you used.
