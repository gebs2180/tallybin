/**
 * The runbook's hand-run export and deletion (docs/ops/runbook.md, "Requests for a person's data") cover the schema:
 *
 * - Its table of tables lists every table in app/db/schema.ts, so a new one fails here until someone decides whether it
 *   is exported and what a deletion does with it.
 * - The SQL in its PowerShell blocks, run here as written, exports all of one account's rows and none of another's, and
 *   deletes or unlinks them as the table says.
 */
import { env } from "cloudflare:workers";
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, it } from "vitest";

import { createDb } from "~/db/client.server";
import * as schema from "~/db/schema";

const runbook = Object.values(
  import.meta.glob<string>("/docs/ops/runbook.md", { query: "?raw", import: "default", eager: true }),
)[0]?.replaceAll("\r\n", "\n");
if (!runbook) throw new Error("docs/ops/runbook.md not found");

const db = createDb(env.DB);
const tables = (Object.values(schema) as unknown[]).filter((value): value is SQLiteTable => is(value, SQLiteTable));

/** Columns the export leaves out on purpose: what would let someone sign in. */
const SECRET_COLUMNS: Record<string, string[]> = {
  session: ["token"],
  account: ["password", "access_token", "refresh_token", "id_token"],
};

/** The runbook's table of tables: name, "In the export" and "On deletion". */
const decisions = [...runbook.matchAll(/^\| `(\w+)` *\|[^|]*\|[^|]*\| *([^|]*?) *\| *([^|]*?) *\|$/gm)].map(
  ([, table = "", exported = "", deleted = ""]) => ({ table, exported, deleted }),
);
const named = (pick: (row: (typeof decisions)[number]) => boolean) => decisions.filter(pick).map(({ table }) => table);

/** The quoted lines of the block that sets `$<name>`, with the address and account id filled in as PowerShell would. */
function sqlLines(name: string, person: { id: string; email: string }): string[] {
  const block = new RegExp(String.raw`\$${name} = [^\n]*@\(\n([\s\S]*?)\n *\) -join`).exec(runbook ?? "")?.[1];
  if (!block) throw new Error(`The runbook has no $${name} block`);
  return block.split("\n").map((line) => {
    const sql = /^ *"([^"]+)"$/.exec(line)?.[1];
    if (!sql) throw new Error(`Not one quoted statement: ${line}`);
    return sql.replaceAll("$id", person.id).replaceAll("$q", person.email.replaceAll("'", "''"));
  });
}

const runAll = async (lines: string[]) =>
  (await env.DB.batch<Record<string, unknown>>(lines.map((sql) => env.DB.prepare(sql)))).map(({ results }) => results);

async function countsFor(person: { id: string; email: string }) {
  const [rows] = await runAll([`SELECT ${sqlLines("count", person).join(", ")}`]);
  return rows?.[0] ?? {};
}

/** One row in every table that can hold something about a person, each holding `name` or the id. */
async function seed(name: string) {
  const id = `user-${name}`;
  const email = `o'${name}@example.test`;
  const own = { userId: id };
  const expiresAt = new Date(Date.now() + 60_000);
  await db.insert(schema.user).values({ id, name, email });
  await db.insert(schema.session).values({ id: `s-${name}`, token: `secret-token-${name}`, expiresAt, ...own });
  await db
    .insert(schema.account)
    .values({ id: `a-${name}`, accountId: id, providerId: "credential", password: `secret-hash-${name}`, ...own });
  await db.insert(schema.client).values({ id: `c-${name}`, label: name, ...own });
  await db.insert(schema.card).values({ id: `k-${name}`, label: name, ...own });
  await db.insert(schema.clientPurchase).values({
    id: `p-${name}`,
    clientId: `c-${name}`,
    cardId: `k-${name}`,
    item: name,
    costCents: 100,
    boughtOn: "2027-01-01",
    ...own,
  });
  await db.insert(schema.feedback).values({ body: name, ...own });
  await db.insert(schema.note).values({ body: name, ...own });
  await db.insert(schema.userActivity).values({ activeDays: 1, lastActiveDay: "2027-01-01", ...own });
  await db.insert(schema.foundingOffer).values({ firstShownAt: new Date(), ...own });
  await db.insert(schema.billingNotice).values({ kind: "paid-from", sentAt: new Date(), ...own });
  await db.insert(schema.purchase).values({ id: `cs_${name}`, productId: "example", ...own });
  await db.insert(schema.waitlist).values({ email, utmSource: "none" });
  await db.insert(schema.verification).values({ id: `v-${name}`, identifier: `reset-${name}`, value: id, expiresAt });
  return { id, email };
}

it("decides on every table in the schema, once", () => {
  expect(named(() => true).sort()).toEqual(tables.map(getTableName).sort());
  for (const { table, exported, deleted } of decisions) {
    expect(exported, `${table}: in the export`).toMatch(/^(Yes|No: )/);
    expect(deleted, `${table}: on deletion`).toMatch(/^(Deleted$|Kept)/);
  }
});

it("exports all of one account's rows, then deletes them, and leaves the other account alone", async () => {
  const alice = await seed("alice");
  const bob = await seed("bob");

  const exported = await runAll(sqlLines("export", alice));
  expect(exported.map((rows) => rows.length)).toEqual(exported.map(() => 1));
  const rows = exported.flat();
  expect(rows.map((row) => row.data).sort()).toEqual(named((row) => row.exported.startsWith("Yes")).sort());
  for (const { data, ...row } of rows) {
    const table = tables.find((candidate) => getTableName(candidate) === data) as SQLiteTable;
    const columns = getTableConfig(table).columns.map((column) => column.name);
    const secret = SECRET_COLUMNS[String(data)] ?? [];
    expect(Object.keys(row).sort(), String(data)).toEqual(columns.filter((name) => !secret.includes(name)).sort());
  }
  expect(JSON.stringify(rows)).not.toMatch(/bob|secret-/);

  // Every table a deletion touches is counted, and had a row to lose.
  const touched = named((row) => row.deleted === "Deleted" || row.table === "purchase").sort();
  const before = await countsFor(alice);
  expect(Object.keys(before).sort()).toEqual(touched);
  expect(Object.values(before)).toEqual(touched.map(() => 1));
  const bobBefore = await runAll(sqlLines("export", bob));

  await runAll(sqlLines("delete", alice));

  expect(Object.values(await countsFor(alice))).toEqual(touched.map(() => 0));
  // Nothing in any table still names them, except the payment, which no longer says whose it was.
  for (const table of tables) {
    const left = JSON.stringify(await db.select().from(table));
    if (table === schema.purchase) expect(left).not.toContain(alice.id);
    else expect(left, getTableName(table)).not.toContain("alice");
  }
  expect(await db.$count(schema.purchase)).toBe(2);
  expect(await runAll(sqlLines("export", bob))).toEqual(bobBefore);
  expect(Object.values(await countsFor(bob))).toEqual(touched.map(() => 1));
});
