# Operations runbook: Bowerkeep

What to do when **https://bowerkeep.autoshed.app** breaks, when someone asks for their data, and how to practise a
restore. Written 2026-12-15 from the lab's live-app ops review (`docs/reviews/2026-12-14-live-app-ops.md` in
`gebs2180/autonomy`). Copied from the template's runbook and adjusted to Bowerkeep.

Every command runs in Windows PowerShell in this app's folder (`~\projects\tallybin`), on an up-to-date `main`
(`git switch main; git pull`) with `npm.cmd ci` done and Wrangler signed in to the lab account
([deploy.md](../deploy.md), steps 0 and 1). Steps marked **Zach** change something live; the rest only read.
Some sections set a PowerShell variable in one block and use it in the next: run those in the same window.

| What                     | Name                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------- |
| Host                     | `https://bowerkeep.autoshed.app`                                                   |
| Worker                   | `tallybin-preview`                                                                 |
| Database                 | `tallybin-preview` (binding `DB`, environment `preview`)                           |
| Logs                     | **Workers & Pages > tallybin-preview > Observability**, or `wrangler tail` (below) |
| Mail for users' requests | `privacy@autoshed.app` (to Zach)                                                   |

## When something looks wrong

The lab's health check (`autonomy`, workflow **live-health**) emails Zach when a check fails. It runs about every 5
hours, sometimes up to 9 apart (its schedule asks for every 30 minutes, but GitHub starts it less often), so a user may
notice first. Its run page has a table of every check. Then, in this order:

1. **Is it down?** Run the smoke test. It names the failing check:

   ```powershell
   npm.cmd run smoke -- https://bowerkeep.autoshed.app
   ```

2. **What is it saying?** `/healthz` names a bad setting or a missing migration:

   ```powershell
   curl.exe -s https://bowerkeep.autoshed.app/healthz
   ```

3. **Did it start at a deploy?** The newest deployment's time against when the trouble started:

   ```powershell
   npx.cmd wrangler deployments list --name tallybin-preview --config wrangler.jsonc
   ```

4. **Live logs** until Ctrl+C. Each user-facing error carries the `X-Request-Id` a user can screenshot:

   ```powershell
   npx.cmd wrangler tail tallybin-preview --format pretty --config wrangler.jsonc
   ```

5. **Is it Cloudflare?** https://www.cloudflarestatus.com/ (Workers and D1).

Then find the incident below. When users are affected, send saved reply 1 the same evening, and reply 2 once it's
fixed.

## The five incidents

### 1. App down

- **You notice:** the health check fails, a user writes, or the smoke test fails.
- **First look:** steps 1–5 above.
- **Likely causes and fixes:**
  - **500 on every page, `config.invalid` in the logs:** a secret is missing or wrong. The log line names it. Put
    it again (Zach) with [deploy.md](../deploy.md), step 6. A Worker that can't start can't log much else.
  - **503 with `checks.migrations` listing files:** the code is newer than the database. Note the bookmark (see
    [Restore](#restore-after-a-bad-change)), then apply them (Zach):

    ```powershell
    npm.cmd run db:migrate:preview
    ```

  - **It started at a deploy:** roll back (Zach), then run the smoke test again:

    ```powershell
    npx.cmd wrangler rollback --name tallybin-preview --message "Down after a deploy" --config wrangler.jsonc
    ```

    A rollback swaps code and config only: migrations and secrets stay ([deploy.md](../deploy.md), step 10).

  - **Error 1027 on every app at once:** the lab account's free daily request limit (100,000). Every app is down
    until midnight UTC; nothing to fix in the code. Send saved reply 1. Moving to Workers Paid is Zach's call.
  - **`exceededCpu` in the logs:** a request went over the free plan's 10 ms of CPU. Note which path; a session can
    look at it.
  - **Cloudflare's status page shows an incident:** wait it out; send saved reply 1 if users are affected.
- **Who to tell:** affected users (saved replies 1 and 2); the lab's main session, so it lands in the notes.

### 2. Data wrong

- **You notice:** a user says a record is missing, doubled or changed, or the admin page shows something odd.
- **First look:** the user's request ID and time; what changed near then (a deploy, a migration):

  ```powershell
  npx.cmd wrangler deployments list --name tallybin-preview --config wrangler.jsonc
  ```

- **Before touching anything**, note the current bookmark, so you can always get back to now:

  ```powershell
  npx.cmd wrangler d1 time-travel info tallybin-preview --config wrangler.jsonc
  ```

- **Likely causes:** a bug, a bad migration, or the user's own edit.
- **Fix:**
  - If it's still getting worse, stop new writes first: roll back to the version before the change (incident 1).
  - If a few rows are wrong, fix them by hand with `wrangler d1 execute`, with the user's OK. A session writes the
    SQL and its read-only `SELECT` check first.
  - Only if the whole database is wrong, restore it ([Restore](#restore-after-a-bad-change)). That rolls back
    **everyone's** changes since then, not just the broken ones.
- **Who to tell:** the user (saved replies 1 and 2), and say plainly what was lost, if anything.

### 3. Email not arriving

- **You notice:** a user says the sign-up or password email never came.
- **First look:** Resend (shared by every project on the account) > **Emails**: search the address, read the status
  (delivered, bounced, complained, or not there at all). Then the Worker's side, while the user tries again:

  ```powershell
  npx.cmd wrangler tail tallybin-preview --format pretty --search email --config wrangler.jsonc
  ```

  `email.sent` means Resend took it; `auth.email.failed` means it didn't go out, and the line gives the reason: one of
  the codes below, from the shared mail Worker (`autoshed-mail`). `auth.email.limited` means the address has had its 3
  emails of that kind this hour, or 6 in a day. Emails that failed don't count.

- **Likely causes:**
  - **`auth.email.limited`:** the mail Worker took the earlier emails, so look those up in Resend; the newest link works for
    1 hour. They can ask again an hour after the first one, or, past the day's 6, the next day. For `verification` there
    are two other ways, each with its own count: signing in sends a new link, and **Forgot your password?** confirms the
    address too.
  - **`app_limit` or `total_limit`:** this app has sent its 50 for the UTC day, or all lab apps together their 90.
    Nothing is queued or retried: the email is lost. Both start again at 00:00 UTC.
  - **`key_refused`:** Resend no longer accepts the mail Worker's key, so no lab app can send. Zach sets a new one
    (`gebs2180/autonomy`, `workers/autoshed-mail/README.md`).
  - **`rejected`:** Resend answered with an error; the HTTP status is Resend's. A 429 is the account's own quota (on
    the free plan, 100 a day and 3,000 a month, shared with projects outside the lab).
  - **`bad_app` or `bad_sender`:** the `MAIL` binding's `props.app` or `EMAIL_FROM` in `wrangler.jsonc` is wrong.
  - **`no_answer`, `unavailable` or `unreachable`:** Resend, or the mail Worker, didn't answer. With `no_answer` the
    email may still arrive.
  - **Bounced:** a typo in the address, or a full mailbox.
  - **Delivered, but not seen:** the spam folder.
  - **Resend paused the account** (bounces over 4% or complaints over 0.08%): Resend's dashboard says so. Every app
    and project on the account stops sending.
  - **The domain's mail records changed:** Resend > **Domains > autoshed.app** no longer shows Verified.
- **Fix:** ask the user to check spam; have them request the email again once the cause is gone.
- **Who to tell:** the user. If it's a limit, a refused key or a paused account, the main session too: other apps
  are hit as well.

### 4. Stripe webhook failing

Checkout is off in Bowerkeep's preview on 2026-12-15 (`CHECKOUT_ENABLED` is `"false"`), so this can't happen yet. It
applies once checkout is on.

- **You notice:** a user paid but has no access, or Stripe emails about failing deliveries.
- **First look:** Stripe (Autoshed account, test mode) > **Developers > Webhooks >** this app's destination
  (`https://bowerkeep.autoshed.app/api/stripe/webhook`) **> Event deliveries**: the failing events and the status the
  app answered. Then the Worker's side:

  ```powershell
  npx.cmd wrangler tail tallybin-preview --format pretty --search stripe --config wrangler.jsonc
  ```

- **Likely causes:**
  - `stripe.webhook.signature_invalid` (answers 400): the signing secret in the Worker isn't this destination's.
    Put the destination's secret again (Zach), [deploy.md](../deploy.md) step 6, `STRIPE_WEBHOOK_SECRET`.
  - 5xx answers: the app is down (incident 1) or `stripe.webhook.failed` names a bug.
- **Fix:** once it answers 200 again, open each failed event in the destination and **Resend** it. The handler is
  idempotent: a resent event that was already handled changes nothing. Stripe retries by itself for up to three
  days in live mode.
- **Who to tell:** each user who paid without getting access (saved reply 2 once they have it).

### 5. Abuse or spam sign-ups

- **You notice:** the admin page's waitlist fills with junk, or Resend's volume jumps.
- **First look:** `/admin` (counts by source); Cloudflare > **Turnstile >** this app's widget (how many solves were
  rejected); Resend > **Emails** (volume, bounces, complaints); the logs for `waitlist.rate_limited`,
  `turnstile.rejected` and `waitlist.honeypot`.
- **Likely cause:** a script posting the public form.
- **Fix (Zach):** Bowerkeep's waitlist form has no off switch (`WAITLIST_ENABLED` is the template's, not this app's):
  ask a session for a PR that tightens the limits or takes the form down. For sign-up, close it at once in the
  dashboard: **Workers & Pages > tallybin-preview > Settings > Variables and Secrets**, set `ACCESS_MODE` to
  `closed`, and **Deploy**. The next `npm.cmd run deploy:preview` puts back what `wrangler.jsonc` says, so ask for a
  PR that sets the same value there. Delete the junk rows from `/admin`. Then check Resend's
  bounce and complaint rates: spam sign-ups that triggered mail hurt them for every project.
- **Who to tell:** the main session.

## Restore after a bad change

D1 Time Travel can put the whole database back to any minute in the last 7 days (30 on Workers Paid). A restore
**overwrites the database in place**, loses every change made after that minute, and cancels running queries. It can
be undone: the restore prints the bookmark of the state it replaced. Time Travel doesn't survive deleting the
database.

1. Save the current state's bookmark and an export first, outside the repository (the file holds users' email
   addresses and password hashes; the export blocks the database for a moment while it runs):

   ```powershell
   npx.cmd wrangler d1 time-travel info tallybin-preview --config wrangler.jsonc
   ```

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\db-exports" | Out-Null; npx.cmd wrangler d1 export tallybin-preview --remote --config wrangler.jsonc --env preview --output "$HOME\db-exports\tallybin-preview-$(Get-Date -Format yyyyMMdd-HHmm).sql"
   ```

2. Pick the minute to go back to, in UTC. This only remembers it:

   ```powershell
   $when = Read-Host "Restore to (UTC, like 2026-12-18T21:00:00Z)"
   ```

3. Just before restoring, note who is in the database (read-only), and keep this window open for step 6. If it prints
   STOP, try again. If it still does because the bad change broke those tables, restore anyway, skip step 6 and ask a
   session to work out who came back:

   ```powershell
   $before = $null; $found = npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --json --command "SELECT 'account' AS entry, id, email FROM user; SELECT 'early access' AS entry, id, email FROM waitlist" | Out-String; if ($LASTEXITCODE -ne 0) { "STOP: the lookup failed"; $found } else { $before = @(($found | ConvertFrom-Json).results | Where-Object { $_.id }); "In the database: $($before.Count)" }
   ```

4. Restore straight after (**Zach**): someone who deletes their account between steps 3 and 4 comes back unlisted.
   Wrangler names the database and asks before it overwrites anything: answer `y` only if the name is
   `tallybin-preview`. Write down the "previous bookmark" it prints: restoring to that undoes this restore.

   ```powershell
   npx.cmd wrangler d1 time-travel restore tallybin-preview --timestamp $when --config wrangler.jsonc
   ```

5. Run the smoke test, then check the data the user reported.

6. See who the restore brought back and who it lost (read-only, same window):

   ```powershell
   if ($null -eq $before) { "STOP: this window doesn't have step 3's list" } else { $found = npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --json --command "SELECT 'account' AS entry, id, email FROM user; SELECT 'early access' AS entry, id, email FROM waitlist" | Out-String; if ($LASTEXITCODE -ne 0) { "STOP: the lookup failed"; $found } else { $after = @(($found | ConvertFrom-Json).results | Where-Object { $_.id }); $back = @($after | Where-Object { @($before.id) -notcontains $_.id }); $lost = @($before | Where-Object { @($after.id) -notcontains $_.id }); "Came back: $($back.Count)"; $back | ForEach-Object { "  $($_.entry): $($_.email)" }; "Lost: $($lost.Count)"; $lost | ForEach-Object { "  $($_.entry): $($_.email)" } } }
   ```

   - **Came back:** they deleted their account, or were taken off the early-access list, after that minute. Remove an
     `account` again with [Delete](#delete), and an `early access` entry on its own from `/admin`, which leaves any
     account alone. If the bad change is what deleted people, they're listed here too and should stay: if you can't
     tell them apart, ask a session before deleting anyone.
   - **Lost:** they joined after that minute. Write to them: they have to sign up, or join the list, again.

7. Once the restore has held, delete the export from step 1: it holds everyone's data.

## Restore drill

The restore drill runs only on the golden template's database (`app-template-preview`), which holds no real data:
the steps are in `docs/ops/runbook.md` in `gebs2180/app-template`, "Restore drill". Never practise a restore on
`tallybin-preview`: use [Restore](#restore-after-a-bad-change) here only for a real incident.

## Requests for a person's data

A user writes to `privacy@autoshed.app` asking for a copy of their data, or for it to be deleted. The app does both by
itself: a signed-in user's account page (`https://bowerkeep.autoshed.app/account`) has a download of their data and
**Delete my account**, which asks for their password. **Point them there first.** Do it by hand, with the commands
below, when they can't sign in (and **Forgot your password?** doesn't help), when they only joined the early-access
list, or when they'd rather we did it.

1. **Answer the same day** that it's received (saved reply 3 or 4 comes later). How fast it's done is Zach's promise
   to set (ops review, decision 5); until he does, aim for within a week.
2. **Check it's them:** only act on a request from the address the account or waitlist row uses. If it comes from
   another address, reply to the account's address and ask them to confirm from there.
3. **Log it** in the private folder (`~\projects\autoshed-private`), not in this repository: the date received, the
   app, export or delete, the date done, and for a delete the bookmark from before it. No email address in the log.

### What each table holds

Every table in the database, and what the commands below do with it. `test/workers/data-request-runbook.test.ts` fails
when a table in `app/db/schema.ts` is missing here, and runs the commands' SQL against two accounts: a new table gets
its row, and its lines in the commands, in the same PR.

| Table                | Holds                                                          | Tied to a person by                     | In the export                              | On deletion                                                                               |
| -------------------- | -------------------------------------------------------------- | --------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `user`               | Name, email address, when the account was made                 | Its `id` and `email`                    | Yes                                        | Deleted                                                                                   |
| `session`            | Sign-ins: when, network address, browser                       | `user_id`                               | Yes, without the sign-in token             | Deleted                                                                                   |
| `account`            | How they sign in, and the password's hash                      | `user_id`                               | Yes, without the hash or any token         | Deleted                                                                                   |
| `client`             | Their clients                                                  | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `card`               | Their cards' labels                                            | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `client_purchase`    | What they bought for clients                                   | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `feedback`           | What they sent through the feedback box                        | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `note`               | Nothing: the template's example table, which no page uses      | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `user_activity`      | How many days they used the app, and the last one              | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `founding_offer`     | When the founding-year offer first appeared to them            | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `billing_notice`     | When we emailed them about paying                              | `user_id`                               | Yes                                        | Deleted                                                                                   |
| `purchase`           | Their payments to us: product, amount, status, Stripe's ids    | `user_id`                               | Yes                                        | Kept, with `user_id` emptied: a payment record with no name or address, to match Stripe's |
| `waitlist`           | Early-access entry: address, business name, city, answer       | `email`; no link to the account         | Yes, by hand only: the app's file omits it | Deleted                                                                                   |
| `verification`       | Pending password resets                                        | `value` is the user's id                | No: short-lived secrets                    | Deleted                                                                                   |
| `payment_revocation` | Refunded and disputed payments                                 | Stripe's payment id only                | No: `purchase` shows the status            | Kept, so a refunded payment can't grant access again                                      |
| `stripe_event`       | Ids of the Stripe events already handled                       | Nothing                                 | No: not about a person                     | Kept, so an event isn't handled twice                                                     |
| `invite`             | Invite links, as hashes, with Zach's label and a count of uses | Nothing: who used a link isn't recorded | No: not tied to an account                 | Kept. If Zach put the person's name in a link's label, ask a session for SQL to change it |
| `rate_limit`         | Sign-in attempts per network address and path                  | A network address, not an account       | No: not tied to an account                 | Kept: old counters are cleared as later attempts come in                                  |
| `form_rate_limit`    | Form and account-email counters                                | A keyed hash, which can't be looked up  | No: can't be matched to a person           | Kept: counters over a day old are cleared as the home page is used                        |
| `page_view`          | Home page views per day and source                             | Nothing                                 | No: counts only                            | Kept: counts only                                                                         |
| `ops_failure`        | Failures: where, and the error's class                         | Nothing                                 | No: not about a person                     | Kept: cleared after 7 days                                                                |
| `email_send_count`   | Emails sent per day                                            | Nothing                                 | No: counts only                            | Kept: cleared after 30 days                                                               |

### Start here, for both

Use one PowerShell window, and keep it open for all the steps. This asks for the address and lowercases it, as the app
does. An address with unusual characters is refused, because it goes into the commands:

```powershell
$id = ""; $q = ""; $email = (Read-Host "The requester's email address").Trim().ToLower(); if ($email -match "^[a-z0-9._+'-]+@[a-z0-9.-]+$") { $q = $email.Replace("'", "''"); "Address: $email" } else { "STOP: not an address these commands can take: $email" }
```

Then find their account (read-only). "No account" is right for someone who only joined the early-access list. If either
block prints STOP, don't go on:

```powershell
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $id = ""; $found = npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --json --command "SELECT id FROM user WHERE email = '$q'" | Out-String; if ($LASTEXITCODE -ne 0) { "STOP: the lookup failed"; $found } else { $id = [string]($found | ConvertFrom-Json).results.id; if ($id) { "Account: $id" } else { "No account" } }
```

### Export

If they can sign in, ask them to use the download on their account page: it's one CSV file with everything tied to the
account. It leaves out their early-access entry, if they have one, so use the commands here if they want that too.

By hand (read-only). First the list of what to read, one line per table:

```powershell
$export = @(
  "SELECT 'user' AS data, * FROM user WHERE id = '$id'"
  "SELECT 'session' AS data, id, created_at, updated_at, expires_at, ip_address, user_agent, user_id FROM session WHERE user_id = '$id'"
  "SELECT 'account' AS data, id, account_id, provider_id, user_id, access_token_expires_at, refresh_token_expires_at, scope, created_at, updated_at FROM account WHERE user_id = '$id'"
  "SELECT 'client' AS data, * FROM client WHERE user_id = '$id'"
  "SELECT 'card' AS data, * FROM card WHERE user_id = '$id'"
  "SELECT 'client_purchase' AS data, * FROM client_purchase WHERE user_id = '$id'"
  "SELECT 'feedback' AS data, * FROM feedback WHERE user_id = '$id'"
  "SELECT 'note' AS data, * FROM note WHERE user_id = '$id'"
  "SELECT 'user_activity' AS data, * FROM user_activity WHERE user_id = '$id'"
  "SELECT 'founding_offer' AS data, * FROM founding_offer WHERE user_id = '$id'"
  "SELECT 'billing_notice' AS data, * FROM billing_notice WHERE user_id = '$id'"
  "SELECT 'purchase' AS data, * FROM purchase WHERE user_id = '$id'"
  "SELECT 'waitlist' AS data, * FROM waitlist WHERE email = '$q'"
) -join "; "
```

Then write them to one JSON file outside the repository. Each row names its table in `data`; a table with nothing in it
shows as an empty `results`:

```powershell
New-Item -ItemType Directory -Force "$HOME\data-requests" | Out-Null; $out = "$HOME\data-requests\tallybin-export-$(Get-Date -Format yyyyMMdd-HHmm).json"; npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --json --command $export | Out-File -Encoding utf8 $out; $out
```

Times are milliseconds since 1970 (UTC), and money is in cents. Read the file once, attach it to saved reply 3, then
delete it:

```powershell
Remove-Item $out
```

Not in the database, so add it if they ask for everything: if they paid, the founding-member record the privacy page
describes ("If you pay").

### Delete

If they can sign in, ask them to use **Delete my account** on their account page: it deletes the same rows, the
early-access entry included. Then only steps 6 and 7 are left. By hand:

1. Note the bookmark, so a mistake can be undone (it goes in the log):

   ```powershell
   npx.cmd wrangler d1 time-travel info tallybin-preview --config wrangler.jsonc
   ```

2. List what to count, one line per table:

   ```powershell
   $count = "SELECT " + (@(
     "(SELECT count(*) FROM user WHERE id = '$id' OR email = '$q') AS user"
     "(SELECT count(*) FROM session WHERE user_id = '$id') AS session"
     "(SELECT count(*) FROM account WHERE user_id = '$id') AS account"
     "(SELECT count(*) FROM client WHERE user_id = '$id') AS client"
     "(SELECT count(*) FROM card WHERE user_id = '$id') AS card"
     "(SELECT count(*) FROM client_purchase WHERE user_id = '$id') AS client_purchase"
     "(SELECT count(*) FROM feedback WHERE user_id = '$id') AS feedback"
     "(SELECT count(*) FROM note WHERE user_id = '$id') AS note"
     "(SELECT count(*) FROM user_activity WHERE user_id = '$id') AS user_activity"
     "(SELECT count(*) FROM founding_offer WHERE user_id = '$id') AS founding_offer"
     "(SELECT count(*) FROM billing_notice WHERE user_id = '$id') AS billing_notice"
     "(SELECT count(*) FROM purchase WHERE user_id = '$id') AS purchase"
     "(SELECT count(*) FROM waitlist WHERE email = '$q') AS waitlist"
     "(SELECT count(*) FROM verification WHERE value = '$id') AS verification"
   ) -join ", ")
   ```

3. See what will go (read-only). If every count is 0, the address isn't in the app:

   ```powershell
   npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --json --command $count
   ```

4. Delete (**Zach**). Payments stay, with the link to the person removed. First the list, which changes nothing yet:

   ```powershell
   $delete = @(
     "DELETE FROM waitlist WHERE email = '$q'"
     "DELETE FROM verification WHERE value = '$id'"
     "DELETE FROM session WHERE user_id = '$id'"
     "DELETE FROM account WHERE user_id = '$id'"
     "DELETE FROM client_purchase WHERE user_id = '$id'"
     "DELETE FROM card WHERE user_id = '$id'"
     "DELETE FROM client WHERE user_id = '$id'"
     "DELETE FROM feedback WHERE user_id = '$id'"
     "DELETE FROM note WHERE user_id = '$id'"
     "DELETE FROM user_activity WHERE user_id = '$id'"
     "DELETE FROM founding_offer WHERE user_id = '$id'"
     "DELETE FROM billing_notice WHERE user_id = '$id'"
     "UPDATE purchase SET user_id = NULL WHERE user_id = '$id'"
     "DELETE FROM user WHERE id = '$id'"
   ) -join "; "
   ```

   Then run it:

   ```powershell
   npx.cmd wrangler d1 execute tallybin-preview --remote --config wrangler.jsonc --env preview --command $delete
   ```

5. Run step 3 again in the same window, which still knows the account's id: every count should be 0.
6. Outside the database:
   - Feedback they sent was also emailed to the addresses in `ADMIN_EMAILS`: delete those emails.
   - If they paid: Stripe > **Customers**, find them, and delete the customer unless a payment is still refundable or
     disputed. The founding-member record stays, as the privacy page says.
   - Full exports in `$HOME\db-exports` made before this deletion, the same day's included, still hold their
     rows until those files are deleted.
   - Resend's log of mail sent to them expires on Resend's own schedule.
7. Send saved reply 4. It says backups expire within 7 days: true of Time Travel, but only true of the export files
   above if they're gone by then. Check before you send it.

## Saved replies

Drafts for Zach to edit before first use. Sent by Zach, from his own mail, never by a session. Replace the words in
square brackets while writing; there are no commands here.

**1. We're looking at it**

> Thanks for telling me. I can see the problem and I'm working on it now. I'll write again as soon as it's fixed,
> and by [tomorrow evening] either way. Nothing you've saved is lost.

(Drop the last sentence unless you've checked it's true.)

**2. It's fixed**

> It's fixed: [one line on what was wrong, in plain words]. [If anything was lost: what, and what you did about
> it.] Sorry for the trouble, and thanks again for saying something. If you see it again, just reply here.

**3. Here's your export**

> Here's everything [app name] holds about you, attached as a file: your account, sign-ins, [notes/records] and
> purchases. It doesn't include card details, which only Stripe, our payment processor, holds. If you'd like any of
> it deleted, just reply.

**4. Your data is deleted**

> Done: your account and everything in it are deleted from [app name]. Backups that still hold a copy expire within
> 7 days, and payment records stay with Stripe, our payment processor. You don't need to do anything else.

**5. We're shutting this down**

> [App name] is closing on [date, at least 30 days away]. Until then everything works as it does now. Before that
> date you can [export your data from the app / reply and I'll send you a copy]. After it, everything is deleted.
> Thank you for trying it.

## After an incident

Two lines to the main session: what happened, when it started and ended, and what would have caught it sooner. If a
step here was wrong or missing, a session fixes this file.
