# Deploying and tearing down the preview

A runbook for the first deploy of this app's `preview` environment to **https://bowerkeep.autoshed.app**, and for
removing it again, from Windows PowerShell in the repository root. `npm run new-app` rewrites the names and the
host in this file (see "Start a new app" in [AGENTS.md](../AGENTS.md)).

The app was called Tallybin until 2026-12-21. Its repository, folder, Workers (`tallybin-preview`) and databases keep
that name, because changing them means moving data, secrets or access, so the commands below use it. The preview also
serves the old address, `tallybin.autoshed.app`, which only redirects to the new one.

Steps marked **Zach** change Cloudflare or Stripe. Only Zach runs them, in his own shell. Secrets never go
into a chat, a file in the repository or a commit: each one is typed or piped straight into `wrangler secret put`.
The other steps only read.

Every `wrangler` command below passes `--config wrangler.jsonc`. After a build, Wrangler otherwise picks up the
built config in `build/server/` (through `.wrangler/deploy/config.json`) instead of the source file.

What to do when the live app breaks, when someone asks for their data, and how to restore the database is in the
[operations runbook](ops/runbook.md).

What is already in place (Zach, 2026-12-04): the lab Cloudflare account with `autoshed.app` (proxied wildcard `*`
AAAA `100::`, DNSSEC, Full (strict) TLS), a deploy API token for that account, and the Autoshed Stripe account.

## 0. Prerequisites

- Node 24 and `npm.cmd ci` done; `main` checked out and up to date (`git switch main; git pull`).
- Your shell is in this app's folder. Every command below acts on the app whose `wrangler.jsonc` is there.
- `wrangler.jsonc` `env.preview` already serves `bowerkeep.autoshed.app`, and the old `tallybin.autoshed.app`, as
  Workers Custom Domains. On deploy, Cloudflare creates an explicit DNS record and a certificate for each host. The
  explicit records are more specific than the wildcard `*` record, so they take over these two hosts and the wildcard
  keeps serving the rest.
  The only conflict Cloudflare documents is an existing **CNAME** for the same host. If one exists, delete it first.

## 1. Sign in to the lab account (Zach)

Check first (read-only). If this already shows the lab account, go to step 2:

```powershell
npx.cmd wrangler whoami
```

Otherwise use one of these:

```powershell
npx.cmd wrangler login
```

Or put the deploy API token in this shell only (it isn't saved anywhere). Paste it at the prompt:

```powershell
$env:CLOUDFLARE_API_TOKEN = [System.Net.NetworkCredential]::new("", (Read-Host -AsSecureString "Cloudflare API token")).Password
```

Then run `whoami` again. It must show the **lab** account (not Rawmark's or Combpatible's), with the same
**Account ID** as `account_id` in `wrangler.jsonc`.

`wrangler login` can create Custom Domains. If you deploy with the API token and step 7 fails with an
authentication error on the domain, the token is missing a permission for Custom Domains. Run
`npx.cmd wrangler login` and deploy again.

## 2. Create the preview database (Zach)

```powershell
npx.cmd wrangler d1 create tallybin-preview --config wrangler.jsonc
```

If Wrangler offers to add the database to the config, answer **No**. The printed `database_id` (a UUID, not a
secret) replaces `REPLACE_WITH_PREVIEW_DATABASE_ID` in `env.preview.d1_databases`. A build session can read it
itself with `npx.cmd wrangler d1 list --config wrangler.jsonc` and commits it through a small PR. Wait for that PR
to merge, then `git switch main; git pull` before step 3.

## 3. Apply the migrations (Zach)

```powershell
npm.cmd run db:migrate:preview
```

This runs `wrangler d1 migrations apply DB --remote --env preview --config wrangler.jsonc` and asks before it
applies anything. Check that it lists every file in `migrations/`, then confirm.

**Once the database holds anyone's records**, note its Time Travel bookmark before every migration, so there is a
point to go back to if the migration goes wrong ([runbook](ops/runbook.md#restore-after-a-bad-change)). Keep the
printed bookmark until the smoke test after the deploy passes:

```powershell
npx.cmd wrangler d1 time-travel info tallybin-preview --config wrangler.jsonc
```

Keep migrations additive (new tables, nullable columns). A migration that drops or renames a column, or adds a
`NOT NULL` column without a default, makes a rollback to the older code fail: it needs its own plan, and the
bookmark above.

## Landing page phase: the short path

While the app is a landing page and waitlist, checkout is off and sign-up is closed (`ACCESS_MODE` `"closed"` in
`wrangler.jsonc`), so Stripe isn't needed: skip step 4 and use the stand-ins under "Without Stripe" in
step 6. Do steps 1 to 3, then 3a, 5, 6 (including its two extra secrets), 7, 7a and 8. A first
version that people are invited into sets `ACCESS_MODE` to `"invite"` instead: make each invite link in `/admin`
after step 7a.
Early access (free, invite-only accounts on preview, not a launch) uses `ACCESS_MODE` `"invite"` with
`EARLY_ACCESS_BANNER` `"true"` in `env.preview.vars` only, so every page says so: Bowerkeep's preview does this.
Invitees must confirm their address, so check that email arrives (step 8) before sending invites: a sign-up whose
email fails has still used its invite.

## 3a. Turnstile widget (Zach)

In the Cloudflare dashboard (lab account > **Turnstile > Add widget**): hostname `bowerkeep.autoshed.app`, mode
**Managed**. The **site key** is public: it goes into `TURNSTILE_SITE_KEY` in `env.preview.vars` in
`wrangler.jsonc`, through a small PR together with the database id. The **secret key** goes only into
`wrangler secret put` in step 6.

## 4. Stripe: webhook endpoint (Zach, test mode)

In the **Autoshed** Stripe account, switch to **test mode** (or the test sandbox). Then go to
**Developers > Webhooks > Add destination**:

- Events from: **Your account**.
- Events, exactly these six (the ones the webhook handles, `WEBHOOK_EVENTS` in `app/lib/stripe-events.ts`):
  - `checkout.session.completed`
  - `checkout.session.async_payment_succeeded`
  - `checkout.session.async_payment_failed`
  - `checkout.session.expired`
  - `charge.refunded` (a full refund revokes the purchase)
  - `charge.dispute.closed` (a lost dispute revokes the purchase)
- Destination type: **Webhook endpoint**.
- Endpoint URL: `https://bowerkeep.autoshed.app/api/stripe/webhook`.

When it's created, open the destination and reveal its **Signing secret** (`whsec_...`). That value goes into
`STRIPE_WEBHOOK_SECRET` in step 6, nowhere else. For a deployed environment the webhook secret always comes from
this dashboard endpoint, never from `stripe listen` (its secret only works for local forwarding).

An app that doesn't take payments yet can skip this step: see "Without Stripe" in step 6.

Every endpoint on the account receives every Checkout event, local `stripe listen` sessions included. The app
ignores sessions whose `metadata.appUrl` isn't its own `APP_URL`, so one test account can serve all apps and
environments. Refunds and disputes find their purchase through its PaymentIntent, so other apps' refunds change
nothing here either.

An endpoint created before the refund events were added needs them added: open the destination, **Edit
destination**, and tick `charge.refunded` and `charge.dispute.closed`.

### Managed Payments (Zach, test mode)

Checkout sets `managed_payments[enabled]` on every session: on unless a product in `app/lib/products.ts` sets
`managedPayments: false`. Turn Managed Payments on for the account in test mode (in the dashboard's settings;
see https://docs.stripe.com/payments/managed-payments/set-up) before testing checkout: sessions that ask for it
are expected to fail while it's off, though this hasn't been tried yet, so the first test checkout confirms it. Before the first live sale, confirm the account's
eligibility and its refund settings (eligible refund requests are approved automatically by default; each one
reaches the app as `charge.refunded` and revokes access).

## 5. Email: the shared mail Worker (nothing to set up)

The app sends through `autoshed-mail`, the lab's one mail Worker (`gebs2180/autonomy`, `workers/autoshed-mail`). It
holds the only Resend key, so an app has none of its own. The `MAIL` binding in `wrangler.jsonc` connects the two, and
its `props.app` (`tallybin`, the name in `package.json`) tells the mail Worker which app is sending.

- **It must exist first.** Cloudflare refuses to deploy an app whose binding names a Worker that isn't in the account.
  `autoshed-mail` is deployed once for the whole lab, from its own README. To check (read-only; it lists the mail
  Worker's deployments, or says the Worker doesn't exist):

  ```powershell
  npx.cmd wrangler deployments list --name autoshed-mail
  ```

- **The sender** (`EMAIL_FROM`) must be at exactly `autoshed.app`. The preview sends as
  `Bowerkeep <noreply@autoshed.app>`.
- **The domain** was verified in Resend once, for every lab app (Zach, 2026-12-04). Its DNS records in the
  `autoshed.app` zone must stay: a DKIM `TXT` at `resend._domainkey`, and an `MX` and an SPF `TXT` at `send`.
- **Limits, per UTC day:** 50 emails for one app, its preview and production together, and 90 for all apps. Past
  either, a send fails and isn't retried ([monitoring](ops/monitoring.md#email-counter)).

Without the binding, `parseConfig` refuses to start when `APP_ENV` is `preview` or `production`: the Worker answers
500 on every page, `/healthz` included, and the smoke test fails.

Until 2026-12-28 the preview had its own `RESEND_API_KEY`. The code no longer reads it. A rollback to a version from
before the move needs it, so Zach deletes it only once live email is checked.

## 6. Set the preview secrets (Zach)

Wrangler asks for each value and doesn't echo it. If the Worker doesn't exist yet, Wrangler offers to create it:
answer yes. The Worker is called `tallybin-preview`.

`BETTER_AUTH_SECRET` is a fresh random value, generated and piped in without being shown:

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))" | npx.cmd wrangler secret put BETTER_AUTH_SECRET --config wrangler.jsonc --env preview
```

Stripe **test** secret key (`sk_test_...`, from **Developers > API keys** in test mode). Live keys are refused:

```powershell
npx.cmd wrangler secret put STRIPE_SECRET_KEY --config wrangler.jsonc --env preview
```

The webhook signing secret from step 4 (`whsec_...`):

```powershell
npx.cmd wrangler secret put STRIPE_WEBHOOK_SECRET --config wrangler.jsonc --env preview
```

The Turnstile secret key from step 3a:

```powershell
npx.cmd wrangler secret put TURNSTILE_SECRET_KEY --config wrangler.jsonc --env preview
```

Who may open `/admin`: your address (comma-separated for more than one). It is a secret only to keep it out of this
public repository:

```powershell
npx.cmd wrangler secret put ADMIN_EMAILS --config wrangler.jsonc --env preview
```

Check that all five are set (this prints names only, read-only):

```powershell
npx.cmd wrangler secret list --config wrangler.jsonc --env preview
```

### Without Stripe

The Worker refuses to start unless the Stripe secrets are set and look right. For a throwaway copy, or an app that
doesn't take payments yet, these stand-ins pass the check without any real key. Checkout then fails.

```powershell
node -e "process.stdout.write(['sk', 'test', 'NotARealKey'].join('_'))" | npx.cmd wrangler secret put STRIPE_SECRET_KEY --config wrangler.jsonc --env preview
```

The webhook stand-in is random, so nobody can sign a fake event:

```powershell
node -e "process.stdout.write('whsec_' + require('node:crypto').randomBytes(24).toString('hex'))" | npx.cmd wrangler secret put STRIPE_WEBHOOK_SECRET --config wrangler.jsonc --env preview
```

## 7. Deploy (Zach)

```powershell
npm.cmd run deploy:preview
```

This first runs `scripts/check-deploy.ts`, which refuses to deploy unless the checkout is `main`, has no
uncommitted changes and matches `origin/main` (it fetches first). If it refuses, do what it says (usually
`git switch main; git pull`) and run the deploy again. (A deploy from a checkout that hadn't pulled once left the
preview on old code after a merge, Zach, 2026-12-05.) For an emergency deploy of another commit, set
`$env:DEPLOY_ANY_COMMIT = "1"` for that one command, or use a rollback (step 10).

It then builds with `CLOUDFLARE_ENV=preview` and runs `wrangler deploy`. The first deploy with a new host also creates
its Custom Domain (DNS record and certificate), which can take a minute or two. The output ends with the version id
and `(custom domain)` after `bowerkeep.autoshed.app` and `tallybin.autoshed.app`.

Every later deploy: once the repository has its Cloudflare token, CI does it on every merge (step 8a). By hand:
pull `main`, run step 3 if `migrations/` changed (noting the bookmark first once the app holds anyone's records),
then this step and the smoke test.

The first deploy of a host also adds it to the lab's health check: a session adds the host to
`scripts/live-hosts.json` in `gebs2180/autonomy` by PR, so a failure reaches Zach.

## 7a. Create your admin account (Zach)

Whatever the `ACCESS_MODE`: this is the only way to make an account for an address in `ADMIN_EMAILS`.
Sign-up answers such an address with "Check your email" like any other, but makes no account and sends nothing. The
command writes the account straight into the database. It asks for your address and a password of at least 15
characters, which isn't shown or saved in plain text. Running it again resets the password and signs that account out
everywhere:

```powershell
npm.cmd run admin:create -- --env preview
```

Then sign in at `https://bowerkeep.autoshed.app/sign-in?redirectTo=%2Fadmin`.

## 7b. The founding-year offer (Zach)

`FOUNDING_OFFER_URL` in `wrangler.jsonc` is the offer's Stripe payment link, and `""` turns the offer off. While it is
set, the client list shows the offer to accounts that are at least 7 days old, have logged a real purchase and have no
founding year. Each account has 14 days from the moment the offer first appeared to it, and the card names its own
closing time. That moment is stored once (`founding_offer` in the schema), so turning the offer off and on again doesn't
restart anyone's days. `/admin` counts the accounts that qualify, whether the offer is on or off, and the offers open now.

Before turning it on, the privacy page has to say this moment is stored (the wording is Zach's).

To end the offer without taking back a date someone was given:

1. Set `FOUNDING_OFFER_CLOSING` to `"true"` and leave `FOUNDING_OFFER_URL` as it is. Accounts already shown the offer
   keep the rest of their 14 days, and it appears to nobody else.
2. Wait until `/admin` shows 0 for "Founding offers open now": 14 days at most.
3. Deactivate the payment link in Stripe, then set `FOUNDING_OFFER_URL` to `""`.

Setting `FOUNDING_OFFER_URL` to `""` first hides the card from everyone at once, including accounts with days left.

A payment link's sale never reaches the app, so record each one by hand. The command asks for the account's email and
the payment's id in Stripe (it starts with `pi_`), and neither is logged or put on a command line:

```powershell
npm.cmd run purchase:grant -- --env preview
```

Running it again for the same payment changes nothing. A member sees "You’re a founding member" on the client list.

If a payment was recorded on the wrong account, don't revoke it: move it. This asks for the wrong account's email, the
right account's email and the payment's id, and changes nothing unless all three match. A refunded payment stays put:

```powershell
npm.cmd run purchase:grant -- --env preview --move
```

After a refund, this asks for the payment id and marks that founding year refunded, for good:

```powershell
npm.cmd run purchase:grant -- --env preview --revoke
```

If a payment was refunded before it was recorded, record it first and then revoke it: until then the app can't tell
whose it was, and goes on offering that account the year.

## 7c. Becoming a paid app (Zach)

`PAID_FROM` in `wrangler.jsonc` is the day Bowerkeep becomes a paid app, as `"2027-03-15"`: midnight Eastern that
day. `""` turns all of this off. A value that isn't a day counts as off too, and the daily failure alert says so.

What setting it does, in order:

1. From 45 days before, the daily job (08:00 UTC) emails every account with a confirmed address, at most 20 a day. A
   founding member is told their start and end; anyone else, until when it stays free for them. Each account gets it
   once; a member refunded later gets it once more, with the words for everyone else. A new account gets it the morning
   after it confirms its address.
2. On the day, founding years start, and run 12 calendar months. The account page shows the dates from the moment
   `PAID_FROM` is set. A payment recorded after the day starts its year when it is recorded.
3. An account without a year can't add or change clients, purchases or cards from that day, or from 30 days after its
   own email if that is later. It can still sign in, read, download and delete the account. An account whose email
   never went out is not limited.
4. 32 days before a founding year ends, its member is emailed the $99 renewal price, once.

Before setting it:

1. Approve the emails' wording (`app/lib/paid-notices.server.ts`) and any change to the privacy page and the terms.
2. Pick a day at least 45 days ahead. A nearer day works, but the accounts are then limited later than the day.
3. End the founding offer (7b): its card says the app is free until a day to come.
4. Set `EARLY_ACCESS_BANNER` to `"false"`, and change the home page (`app/routes/home.tsx`): both say early access is
   free, and the home page's price is "$12 a month" where the emails say $120 a year.
5. Decide how the $120 year is paid and recorded. There is no product for it yet: `purchase:grant` records founding
   years only, and would tell a $120 buyer that they can renew at $99.

Then set `PAID_FROM` in `env.preview` and merge. Once emails have gone out, don't move the day: they name it, and
nobody gets a second one. Setting it back to `""` stops the emails and lifts every limit at once; the record of who was
told stays.

**"emails may not have gone out"** in a failure alert: the mail Worker didn't answer, so the app doesn't know, and it
won't risk a second email. It reports them daily until they are settled. List them:

```powershell
npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --command "SELECT billing_notice.id, user.email, kind, datetime(claimed_at / 1000, 'unixepoch') AS tried_at FROM billing_notice JOIN user ON user.id = user_id WHERE sent_at IS NULL AND claimed_at IS NOT NULL"
```

Look each address up in Resend's log. Ask a session for the SQL for those ids: an email that went out gets `sent_at` set
to `claimed_at`, and one that didn't gets `claimed_at` emptied, so the next run sends it.

## 8. Smoke test (anyone)

```powershell
npm.cmd run smoke -- https://bowerkeep.autoshed.app
```

Read-only. It checks `/healthz` (configuration valid, D1 answering, every migration in the build applied), the
home page and its security headers, that `/dashboard` turns anonymous visitors away, and that
`GET /api/stripe/webhook` is refused. It prints the version id and the git commit the Worker was built from: check
that the commit is `git rev-parse --short origin/main`.

- `/healthz` answers 500: read the logs (step 9). `config.invalid` names the missing or wrong setting.
- `/healthz` answers 503 with `checks.migrations` listing files: the database is missing those migrations. Run
  step 3, then the smoke test again.

Then check the landing page by hand in a browser:

1. Open `https://bowerkeep.autoshed.app/?utm_source=direct-note` in a private window, wait for the spam check and
   join the list with a test address and a test answer.
2. Sign in at `/sign-in?redirectTo=%2Fadmin` (step 7a). The row is there under `direct-note`, with its answer and a view
   counted.
3. Delete the test row. With `ACCESS_MODE` `"closed"`, check that `/sign-up` answers "Page not found".

With `ACCESS_MODE` `"invite"`: in `/admin`, make an invite link (1 use, 1 day), open it in a private window and sign
up with a test address. Confirm the address, check the welcome email arrives, and that the invite now shows
"used up". Then delete the test account from its account page.

The checkout checks come back with the MVP, when `CHECKOUT_ENABLED` is `"true"`.

## Before launch (Zach, after Gate 0)

- **`privacy@autoshed.app` must receive mail**, because the privacy note sends deletion requests there. For example:
  Cloudflare dashboard > `autoshed.app` > **Email > Email Routing**, with a rule that forwards `privacy@` to you.
  Send it a test message. Check that Resend's records for sending still show **Verified** afterwards.
- Production: its database, `APP_URL`, `routes`, its own Turnstile widget (or the same widget with the
  production hostname added) and every secret, then the migrations, the deploy and `admin:create -- --env production`.
- The demand test runs no ads (Zach, 2026-12-07). Links sent to organizers who reply use `?utm_source=direct-note`.
  Anything else counts as `other`, or `none` without a source.

## 8a. Preview deploys from CI

After the first deploy, GitHub Actions redeploys the preview on every merge, so steps 3, 7 and 8 no longer need
running by hand. (Zach, 2026-12-18: autonomy `docs/decisions.md`, "Fewer manual steps for Zach until the builder
agent runs", PR #149, item 2.)

### What runs, and when

The `deploy preview` job in `.github/workflows/ci.yml` runs after `typecheck`, `lint`, `test`, `build` and `e2e` all
pass for a push to `main` in a `gebs2180` repository. Never for a pull request, a fork or by hand. In order:

1. Skips, with a notice and a green check, when the repository has no `CLOUDFLARE_API_TOKEN` secret. GitHub also
   withholds secrets from a run whose actor is Dependabot, so such a run skips the same way: the next merge deploys.
2. Skips, with a notice, when `main` has already moved past this commit: the newer commit's run deploys instead.
3. Reads the preview URL from `wrangler.jsonc` (`env.preview.vars.APP_URL`, through `scripts/preview-url.ts`).
4. Prints the database's Time Travel bookmark into the log (the "before" point for a restore).
5. `npm run db:migrate:preview` (step 3), then `npm run deploy:preview` (step 7, with its `check-deploy.ts` check),
   then `npm run smoke` against the preview URL (step 8), then checks that `/healthz` reports this commit.

Any failure turns the run red. Deploys never run two at a time and are never cancelled halfway: a newer merge waits
for the running deploy. Only one run waits at a time, and a newer one replaces it (the replaced run shows as
cancelled), so the preview ends on the latest `main` without deploying every commit in between. An older commit
that has been overtaken skips even when the newer one then fails CI: the preview then stays where it was until the
next green merge.

**Production stays manual.** Nothing in CI can reach `env.production`: Zach runs `db:migrate:production` and
`deploy:production` himself, as before.

### The Cloudflare API token (Zach)

Cloudflare offers GitHub Actions no keyless sign-in, so each app repository holds one long-lived API token, as a
GitHub Actions secret. In the Cloudflare dashboard, open the lab account and create an **Account API token**
(Manage Account > Account API Tokens > Create Token > Custom token), so it doesn't depend on a user. Name it
`tallybin preview deploy (GitHub Actions)` and give it exactly:

| Permission                               | Resources                     | Why                                                                                                                                                                                                      |
| ---------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account · **Workers Scripts** · **Edit** | The lab account only          | `wrangler deploy`: upload the Worker, its cron trigger and settings, and check `secrets.required`                                                                                                        |
| Account · **D1** · **Edit**              | The lab account only          | `wrangler d1 migrations apply --remote`, and reading the Time Travel bookmark                                                                                                                            |
| Zone · **Workers Routes** · **Edit**     | Specific zone: `autoshed.app` | `wrangler deploy` reads and updates the Worker's Custom Domains. Not in Cloudflare's docs for this case: a Wrangler bug report (workers-sdk #16436) shows those calls refused with Workers Scripts alone |

Nothing else: no DNS, no user permissions, no client IP filter (GitHub's runners have no fixed addresses). If the
first run still fails with `Authentication error [code: 10000]`, add **Zone · Zone · Read** on `autoshed.app`
(Wrangler looks up the zone of a route), and record here which permission it needed.

Creating a host: Zach's first deploy by hand (step 7) made the DNS record of `tallybin.autoshed.app`. Wrangler adds a
new host to `routes` with the same Workers calls, and Cloudflare makes the record itself, so this token should be able
to, but Cloudflare's docs don't say so and it hasn't been seen yet. If the deploy fails at the Custom Domain, the new
Worker may already be live without the new host: deploy by hand at once (step 7).

Know what it can reach: Cloudflare can't limit Workers Scripts or D1 to one Worker or database, so the token can
edit every Worker and database on the lab account, production included. That is why it lives only as a secret of
the `preview` GitHub environment, which accepts only `main`, reaches only the three Wrangler steps of the deploy job, and expires.

**TTL: 90 days.** Set the token's end date 90 days out, then record it here and put a reminder in your calendar a
week before:

- Token expires: _not created yet_

Store it as a secret of the `preview` environment, never as a repository secret: a repository secret can be read by a
workflow edited on any branch, an environment secret only by jobs the environment accepts. Create the environment
once, limited to `main`:

```powershell
gh api -X PUT repos/gebs2180/tallybin/environments/preview -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"
```

```powershell
gh api -X POST repos/gebs2180/tallybin/environments/preview/deployment-branch-policies -f name=main -f type=branch
```

Then store the token. This form asks for the value, so the token never lands in your shell history:

```powershell
gh secret set CLOUDFLARE_API_TOKEN --env preview --repo gebs2180/tallybin
```

Then deploy the latest `main` once, by re-running its CI run (a merge does the same):

```powershell
gh run rerun (gh run list --repo gebs2180/tallybin --workflow ci.yml --branch main --event push --limit 1 --json databaseId --jq '.[0].databaseId') --repo gebs2180/tallybin
```

### Seeing a skipped or failed run

Open https://github.com/gebs2180/tallybin/actions/workflows/ci.yml?query=branch%3Amain and the run's
`deploy preview` job. A skipped deploy shows a notice saying why, at the top of the run's summary. A failed one
names the step: read its log, and for the Worker itself the live logs (step 9). Or from PowerShell:

```powershell
gh run list --repo gebs2180/tallybin --workflow ci.yml --branch main --limit 5
```

- **Smoke test or `/healthz` failed after a deploy**: the new version is live. Roll back (step 10) if it's broken.
- **Migrations failed**: the code wasn't deployed. Read the error; to undo a migration that half-applied, restore
  to the bookmark the run printed ([runbook](ops/runbook.md#restore-after-a-bad-change)).
- **`check-deploy` refused** ("HEAD is ... but origin/main is ..."): a newer merge landed during the run. Its own
  run deploys; nothing to do.

### When the token expires or leaks

An expired or revoked token fails the first Wrangler step with an authentication error. Create a new token as
above, store it with the same `gh secret set --env preview` command, update the expiry date here and in your calendar, and re-run
the last `main` run. Delete the old token in the dashboard. If a token may have leaked, delete it in the dashboard
first: that stops it at once.

## 8b. Owner-only files (Zach)

Some files decide how every pull request is judged: the workflows, the review guide, the rules in `AGENTS.md`, the
deny rules, the check scripts. A pull request that touches one fails the `owner-paths` check until Zach has marked
it (AGENTS.md, "Owner-only files"; Zach, 2026-12-20). The list is `.github/owner-paths.json`.

### Once per repository

In the repository's folder, in this order:

1. Allow the workflow's trigger. GitHub blocks `pull_request_target` in public repositories unless an Actions policy
   allows it; until then every run of the workflow ends in "Startup failure" and no check reports. The policy in
   `docs/ops/actions-policy-owner-paths.json` allows that one event for that one workflow file, and leaves every
   other workflow under GitHub's default:

   ```powershell
   gh api --method POST "repos/{owner}/{repo}/actions/policies" -H "X-GitHub-Api-Version: 2026-03-10" --input docs/ops/actions-policy-owner-paths.json
   ```

   The same by hand: Settings, Actions, Policies, new policy; target the workflow path
   `.github/workflows/owner-paths.yml`; under "Restrict events" allow `pull_request_target` only; enforcement
   Active. `gh` fills in `{owner}` and `{repo}` from the folder.

2. Create the label that is the mark:

   ```powershell
   gh label create owner-approved --color B60205 --description "The owner has read this pull request's owner-only changes"
   ```

3. Open any pull request and confirm a check named `owner-paths` reports on it. A required check that never reports
   blocks every pull request.
4. Apply the ruleset on `main`, which requires `typecheck`, `lint`, `test`, `build`, `e2e` and `owner-paths`.
   `docs/ops/main-ruleset.json` is the whole ruleset. For a repository that has none yet:

   ```powershell
   gh api --method POST "repos/{owner}/{repo}/rulesets" --input docs/ops/main-ruleset.json
   ```

   For one that has a ruleset, replace it by its id (listed by `gh api "repos/{owner}/{repo}/rulesets"`), with
   `--method PUT` and `rulesets/` followed by the id.

5. Add deny rules for the label commands to `.claude/settings.json` (Zach's edit; sessions are denied it), so a
   session doesn't add the mark by accident. They match command text only, like every deny rule.

A pull request last changed before step 1 has no `owner-paths` result. Push a commit to it, or close and reopen it.

### Marking a pull request

The failed check lists the owner-only files. Read those changes, then add the label `owner-approved` on the pull
request's page, or:

```powershell
gh pr edit --add-label owner-approved
```

run on the pull request's branch. The check runs again and passes, and auto-merge takes over.

- The mark covers the commits it was given to. A new commit, or a new base branch, removes the label and the check
  fails again.
- Only the run started by adding the label passes. If the check runs again for another reason (the description was
  edited, another label changed) it fails, with the label still showing: remove the label and add it again.
- Only a label added by the repository's owner counts.

### Limits

Every session acts on GitHub as Zach, so a session could add the label itself. The gate stops the accidental case:
a well-meant change that rewrites a rule or a check inside an ordinary pull request. It is not proof against a
session that sets out to get past it. A separate GitHub identity for build agents, with code-owner review, comes
before the first builder pilot (autonomy `docs/decisions.md`, 2026-12-20).

## 9. Live logs (anyone signed in)

```powershell
npx.cmd wrangler tail tallybin-preview --format pretty --config wrangler.jsonc
```

This streams requests and the app's JSON log lines (`config.invalid`, `stripe.webhook.processed`, `email.sent`,
and so on) until you press Ctrl+C. Logs never contain secrets, cookies or query strings. The same logs are under
**Workers & Pages > tallybin-preview > Observability** in the dashboard.

## 10. Roll back (Zach)

List the recent deployments and versions (read-only):

```powershell
npx.cmd wrangler deployments list --name tallybin-preview --config wrangler.jsonc
```

Go back to the previous version, or name one from the list:

```powershell
npx.cmd wrangler rollback --name tallybin-preview --message "Why you rolled back" --config wrangler.jsonc
```

```powershell
$version = Read-Host "Version ID from the list"; npx.cmd wrangler rollback $version --name tallybin-preview --message "Why you rolled back" --config wrangler.jsonc
```

A rollback swaps the Worker's code and configuration only. Two things stay as they are:

- **D1 migrations stay applied.** Keep migrations additive (new tables and nullable columns), so an older version
  still runs against the newer schema.
- **Secrets stay as they are.** If a deploy went wrong because of a secret, put the right value again with step 6.

After a rollback, run the smoke test (step 8) again.

## 10a. Weekly export (Zach)

Once the app holds anyone's records, keep a weekly export, because Time Travel only reaches back 7 days (30 on
Workers Paid) and doesn't outlive a deleted database. The file holds users' email addresses and password hashes, so
it goes outside the repository. Where these files live and for how long is Zach's decision (ops review, decision 6);
until then, this folder in his home, and the last four kept. The export makes the database unavailable for a moment
while it runs, so run it when the app is quiet:

```powershell
New-Item -ItemType Directory -Force "$HOME\db-exports" | Out-Null; npx.cmd wrangler d1 export tallybin-preview --remote --config wrangler.jsonc --env preview --output "$HOME\db-exports\tallybin-preview-$(Get-Date -Format yyyyMMdd).sql"
```

Delete all but the four newest:

```powershell
Get-ChildItem "$HOME\db-exports\tallybin-preview-*.sql" | Sort-Object Name -Descending | Select-Object -Skip 4 | Remove-Item
```

## 11. Tear down

For a dead app or a throwaway copy. **Never run this in the golden template's own repository**: its preview stays
up. Deleting is **permanent**: check that every prompt names `tallybin-preview` before you confirm. A production
environment is removed the same way, with `--env production` and the `-production` names.

0. **Keep the app's promises first (Zach).** Read the privacy note on the home page: the landing page promises "if
   we decide not to build it, we delete the list". If people have accounts or records, tell them before it closes
   with saved reply 5 in the [runbook](ops/runbook.md#saved-replies) (30 days' notice is the review's proposal; the
   rule is Zach's decision, queue G9), and say whether they can get an export. Then ask a session to remove the host
   from `scripts/live-hosts.json` in `gebs2180/autonomy` by PR, so the health check stops checking it.

1. **Keep the data only if the promise allows it (Zach).** Skip this step when the privacy note promises deletion,
   and delete the weekly exports (step 10a) too. Otherwise, the export holds users' email addresses and password
   hashes, so it goes outside the repository:

   ```powershell
   npx.cmd wrangler d1 export tallybin-preview --remote --config wrangler.jsonc --env preview --output "$HOME\tallybin-preview.sql"
   ```

2. **Stop the CI deploys (Zach)**, or the next merge redeploys the Worker (step 8a). Delete the repository's
   secret, then the token itself in the Cloudflare dashboard:

   ```powershell
   gh secret delete CLOUDFLARE_API_TOKEN --env preview --repo gebs2180/tallybin
   ```

   **Delete the Worker (Zach).** Its secrets and its Custom Domains, `bowerkeep.autoshed.app` and
   `tallybin.autoshed.app`, go with it:

   ```powershell
   npx.cmd wrangler delete --config wrangler.jsonc --env preview
   ```

3. **Delete the database (Zach)**, after the Worker that uses it:

   ```powershell
   npx.cmd wrangler d1 delete tallybin-preview --config wrangler.jsonc --env preview
   ```

   If the app turned on R2 or Queues in `wrangler.jsonc`, delete its buckets and queues too.

4. **Outside Cloudflare's Workers and D1 (Zach).** In the Cloudflare dashboard, check that
   `autoshed.app > DNS > Records` has no record left for `bowerkeep.autoshed.app` or `tallybin.autoshed.app`. Leave the
   wildcard `*` record and the domain's mail records. In Stripe, delete this app's webhook destination (step 4). Email needs no cleanup:
   the app has no key of its own. Archive the GitHub repository if the app is gone for good.

5. **Check (anyone, read-only).** The host falls back to the wildcard record, which has no server behind it, so this
   prints `522`:

   ```powershell
   curl.exe -s -o NUL -w "%{http_code}" https://bowerkeep.autoshed.app/healthz
   ```

   This fails with "This Worker does not exist on your account" (code 10007):

   ```powershell
   npx.cmd wrangler deployments list --name tallybin-preview --config wrangler.jsonc
   ```

   And this no longer lists `tallybin-preview`:

   ```powershell
   npx.cmd wrangler d1 list --config wrangler.jsonc
   ```
