/**
 * Records a founding year paid through the Stripe Payment Link, which never reaches the app's webhook as a purchase.
 * The owner runs it in their own shell: it asks for the account's email address and Stripe's payment id (pi_...).
 *
 *   npm run purchase:grant -- --env preview       (or --env production, or --local)
 *   npm run purchase:grant -- --env preview --move
 *   npm run purchase:grant -- --env preview --revoke
 *
 * Running it twice records one purchase. --move asks for the wrong account, the right account and the payment id, and
 * moves a payment recorded on the wrong one. --revoke asks for the payment id only and marks that purchase refunded,
 * for good. What was typed goes to Wrangler in a temporary file, never on a command line or into a log.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { ask, wranglerTarget } from "./create-admin.ts";
import {
  buildGrantSql,
  buildMoveSql,
  buildRevokeSql,
  checkPaymentId,
  grantOutcome,
  moveOutcome,
  READ_BACK_SQL,
  revokeOutcome,
  type Outcome,
  type ReadBackRow,
} from "./lib/grant-sql.ts";
import { isMain } from "./lib/is-main.ts";

/** `--move` or `--revoke`, never both: with neither, a payment is recorded. */
export function grantOptions(args: readonly string[]): { target: string[]; revoke: boolean; move?: true } | null {
  const modes = args.filter((arg) => arg === "--revoke" || arg === "--move");
  const target = modes.length > 1 ? null : wranglerTarget(args.filter((arg) => arg !== "--revoke" && arg !== "--move"));
  return target && { target, revoke: modes[0] === "--revoke", ...(modes[0] === "--move" ? { move: true } : {}) };
}

/** Runs `wrangler <args>`. `capture` keeps its output from the terminal and returns it. */
export type RunWrangler = (args: readonly string[], capture: boolean) => { status: number | null; stdout: string };

type Request = { target: readonly string[]; paymentId: string; run: RunWrangler } & (
  | { revoke: false; move?: false; email: string }
  | { revoke: false; move: true; from: string; to: string }
  | { revoke: true; move?: false }
);

/** Writes the change, then reads the database back: Wrangler doesn't say which rows a remote file changed. */
export function recordPurchase(request: Request): Outcome {
  const { target, paymentId, run } = request;
  const now = Date.now();
  let sql: string;
  if (request.move) sql = buildMoveSql({ from: request.from, to: request.to, paymentId, now });
  else if (request.revoke) sql = buildRevokeSql({ paymentId, now });
  else sql = buildGrantSql({ email: request.email, paymentId, now });
  const execute = ["d1", "execute", "DB", ...target, "--config", "wrangler.jsonc"];

  const dir = mkdtempSync(join(tmpdir(), "grant-"));
  try {
    const file = join(dir, "grant.sql");
    writeFileSync(file, sql, { encoding: "utf8", mode: 0o600 });
    if (run([...execute, "--file", file], false).status !== 0) {
      throw new Error("wrangler d1 execute failed. Are the migrations applied?");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const answer = run([...execute, "--json", "--command", READ_BACK_SQL], true);
  const rows = answer.status === 0 ? parseRows(answer.stdout) : null;
  if (!rows) {
    throw new Error("The change was sent, but wrangler couldn't read the result. Run the same command again to check.");
  }
  if (request.move) return moveOutcome(rows, { from: request.from, to: request.to, paymentId, now });
  return request.revoke ? revokeOutcome(rows, { paymentId }) : grantOutcome(rows, { email: request.email, paymentId });
}

function parseRows(stdout: string): ReadBackRow[] | null {
  try {
    const parsed = JSON.parse(stdout) as { results: ReadBackRow[] }[];
    return parsed.flatMap((entry) => entry.results);
  } catch {
    return null;
  }
}

async function main(root: string, args: string[]): Promise<void> {
  const options = grantOptions(args);
  if (!options) {
    throw new Error("Usage: npm run purchase:grant -- --env preview | --env production | --local [--move | --revoke]");
  }
  const wrangler = resolve(root, "node_modules/wrangler/bin/wrangler.js");
  if (!existsSync(wrangler)) throw new Error("Wrangler is not installed. Run npm install first.");
  if (!process.stdin.isTTY) throw new Error("Run this in your own terminal: it asks for the payment's details.");

  const run: RunWrangler = (wranglerArgs, capture) => {
    // Ctrl+C at Wrangler's question ends Wrangler only: this script must live on to delete the temporary file.
    const outlive = () => undefined;
    process.on("SIGINT", outlive);
    const result = spawnSync(process.execPath, [wrangler, ...wranglerArgs], {
      cwd: root,
      stdio: capture ? ["inherit", "pipe", "inherit"] : "inherit",
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      // Wrangler otherwise keeps a debug log on disk.
      env: { ...process.env, WRANGLER_WRITE_LOGS: "false" },
    });
    process.off("SIGINT", outlive);
    return { status: result.status, stdout: result.stdout ?? "" };
  };

  const askEmail = async (question: string) => {
    const email = (await ask(question)).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("That doesn't look like an email address.");
    return email;
  };

  let outcome: Outcome;
  if (options.move) {
    const from = await askEmail("The wrong account's email (where the payment is now): ");
    const to = await askEmail("The right account's email: ");
    const paymentId = checkPaymentId((await ask("Stripe payment id to move (pi_...): ")).trim());
    outcome = recordPurchase({ target: options.target, revoke: false, move: true, from, to, paymentId, run });
  } else if (options.revoke) {
    const paymentId = checkPaymentId((await ask("Stripe payment id to revoke (pi_...): ")).trim());
    outcome = recordPurchase({ target: options.target, revoke: true, paymentId, run });
  } else {
    const email = await askEmail("The account's email: ");
    const paymentId = checkPaymentId((await ask("Stripe payment id (pi_...): ")).trim());
    outcome = recordPurchase({ target: options.target, revoke: false, email, paymentId, run });
  }
  if (!outcome.ok) throw new Error(outcome.message);
  console.log(`\n${outcome.message}`);
}

if (isMain(import.meta.url)) {
  await main(process.cwd(), process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
