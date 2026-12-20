/**
 * Properties of the ledger's money (app/lib/ledger.ts, app/lib/ledger.server.ts and the pages that show totals),
 * in integer cents, through the routes and against the local D1 database. The example tests in ledger.test.ts
 * stay: these cover the sequences and amounts they can't enumerate.
 *
 * The rules, as the code has them (a purchase is one amount with one status; there is no partial return):
 * - What a client owes is the sum of their purchases that are "kept" and not yet invoiced.
 * - The to-return list is every purchase with status "to_return", across clients.
 * - "Mark as invoiced" takes kept purchases off what the client owes; undoing it puts them back.
 * - Changing a purchase's status never changes whether it was invoiced.
 *
 * For any sequence of the things an organizer can do (`step`):
 *
 * 1. Every total a page shows equals the sum of its entries, and equals a plain model of the rules above: what
 *    each client owes (the client list and the client page), the to-return list's total and count.
 * 2. No total is negative, and a cost that isn't a plain amount of dollars and cents is refused.
 * 3. Marking purchases invoiced or returned, then undoing it, leaves every total as it was.
 * 4. "Mark as invoiced" marks the same purchases in one call as in several, however the ids are split.
 * 5. The account's CSV export, read back with a standard CSV parser, holds every amount to the cent.
 *
 * How to replay a failure from its seed: docs/property-tests.md.
 */
import { parse } from "csv-parse/sync";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { card, client, clientPurchase, CLIENT_PURCHASE_STATUSES, type ClientPurchaseStatus } from "~/db/schema";
import { centsToInput, formatCents, invoiceText, LIMITS, parseCostCents } from "~/lib/ledger";
import * as exportCsv from "~/routes/account.export-csv";
import * as clientPage from "~/routes/client";
import * as dashboard from "~/routes/dashboard";
import * as purchaseEdit from "~/routes/purchase-edit";
import * as purchaseNew from "~/routes/purchase-new";
import * as toReturn from "~/routes/to-return";

import { APP_URL, createAppContext, createSignedInUser, get, routeArgs, thrownBy } from "./helpers";
import { PROPERTY_TIMEOUT_MS, propertyRun } from "./property";

const CLIENTS = 2;

/** What the test knows about a purchase: enough to say what every total must be. */
interface Entry {
  id: string;
  /** Index of its client. */
  client: number;
  cents: number;
  status: ClientPurchaseStatus;
  invoiced: boolean;
}

const cents = fc.oneof(
  fc.integer({ min: 0, max: LIMITS.costCents }),
  // Small amounts and the ends of the range, where cents and rounding go wrong first.
  fc.constantFrom(0, 1, 5, 10, 99, 100, 101, 1005, 8994, 999_999, LIMITS.costCents - 1, LIMITS.costCents),
);
const status = fc.constantFrom(...CLIENT_PURCHASE_STATUSES);

/** Exact dollars-and-cents text for an amount, built from integers so it shares no code with the app. */
function dollars(amount: number, style: "plain" | "dollar_sign" | "commas" | "short" = "plain"): string {
  const whole = String(Math.floor(amount / 100));
  const fraction = String(amount % 100).padStart(2, "0");
  if (style === "dollar_sign") return `$${whole}.${fraction}`;
  if (style === "commas") return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${fraction}`;
  // "12.5" for 12.50, "12" for 12.00.
  if (style === "short")
    return fraction === "00" ? whole : fraction.endsWith("0") ? `${whole}.${fraction[0]}` : `${whole}.${fraction}`;
  return `${whole}.${fraction}`;
}
const costStyle = fc.constantFrom("plain" as const, "dollar_sign" as const, "commas" as const, "short" as const);

/** Text the cost field must refuse: not a plain amount of at most two decimals. */
const badCost = fc.constantFrom("-5.00", "-0.01", "1e3", "12.345", "", "abc", "1,2.3.4", "100001", "0x10", "١٢");

let who: { id: string; cookie: string };
let clientIds: string[];

beforeAll(async () => {
  who = await createSignedInUser("ledger-properties@example.test");
});

const db = () => createAppContext().app.db;
const args = (request: Request, params: Record<string, string> = {}) =>
  ({ ...routeArgs(request, createAppContext().context), params }) as never;

function post(path: string, body: Record<string, string> | URLSearchParams): Request {
  return new Request(new URL(path, APP_URL), {
    method: "POST",
    body: body instanceof URLSearchParams ? body : new URLSearchParams(body),
    headers: { Cookie: who.cookie, Origin: APP_URL },
  });
}

/** An empty ledger with CLIENTS clients: the database is shared by every case in the file. */
async function freshLedger() {
  await db().delete(clientPurchase).where(eq(clientPurchase.userId, who.id));
  await db().delete(client).where(eq(client.userId, who.id));
  await db().delete(card).where(eq(card.userId, who.id));
  clientIds = Array.from({ length: CLIENTS }, () => crypto.randomUUID());
  await db()
    .insert(client)
    .values(clientIds.map((id, index) => ({ id, userId: who.id, label: `Client ${index + 1}` })));
}

/** Writes purchases straight to the database, where a property needs many and isn't about how they got there. */
async function insertEntries(planned: Omit<Entry, "id">[]): Promise<Entry[]> {
  const entries = planned.map((entry) => ({ ...entry, id: crypto.randomUUID() }));
  const inserts = entries.map((entry) =>
    db()
      .insert(clientPurchase)
      .values({
        id: entry.id,
        userId: who.id,
        clientId: clientIds[entry.client]!,
        item: "Bins",
        costCents: entry.cents,
        boughtOn: "2026-12-08",
        status: entry.status,
        returnedOn: entry.status === "returned" ? "2026-12-10" : null,
        invoicedOn: entry.invoiced ? "2026-12-12" : null,
      }),
  );
  // D1 takes about 100 statements a batch comfortably.
  for (let start = 0; start < inserts.length; start += 50) {
    const [first, ...rest] = inserts.slice(start, start + 50);
    if (first) await db().batch([first, ...rest]);
  }
  return entries;
}

const purchaseForm = (entry: { cents: number; status: ClientPurchaseStatus }, cost = dollars(entry.cents)) => ({
  intent: "save",
  item: "Bins",
  store: "A store",
  cost,
  card: "",
  boughtOn: "2026-12-08",
  status: entry.status,
  returnBy: "",
  returnedOn: "",
});

const clientAction = (index: number, body: Record<string, string> | URLSearchParams) =>
  clientPage.action(args(post(`/clients/${clientIds[index]!}`, body), { clientId: clientIds[index]! }));

const invoiceForm = (ids: string[]) => {
  const form = new URLSearchParams({ intent: "invoice" });
  for (const id of ids) form.append("purchaseId", id);
  return form;
};

const sum = (entries: { cents: number }[]) => entries.reduce((total, entry) => total + entry.cents, 0);
const byId = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));

/**
 * Every total the pages show, read through their loaders, each checked against the sum of the entries the same
 * page lists.
 */
async function shownTotals() {
  const list = await dashboard.loader(args(get("/dashboard", who.cookie)));
  const returns = await toReturn.loader(args(get("/to-return", who.cookie)));
  const clients = [];
  for (const id of clientIds) {
    const page = await clientPage.loader(args(get(`/clients/${id}`, who.cookie), { clientId: id }));
    const row = list.clients.find((candidate) => candidate.id === id);
    if (!row) throw new Error("client missing from the list");
    const owed = page.purchases.filter((entry) => entry.status === "kept" && entry.invoicedOn === null);
    const owes = owed.reduce((total, entry) => total + entry.costCents, 0);

    // The client list's "owes" (summed in SQL) is the client page's (summed from its rows).
    expect(row.owesCents, "client list owes").toBe(owes);
    expect(row.purchases, "client list purchase count").toBe(page.purchases.length);
    expect(row.toReturn, "client list to-return count").toBe(
      page.purchases.filter((entry) => entry.status === "to_return").length,
    );
    // "Copy for invoice" ends in the same total.
    expect(invoiceText("Client", owed, page.today).split("\n").at(-1)).toBe(`Total: ${formatCents(owes)}`);
    clients.push({
      owes,
      entries: byId(
        page.purchases.map((entry) => ({
          id: entry.id,
          client: clientIds.indexOf(entry.clientId),
          cents: entry.costCents,
          status: entry.status,
          invoiced: entry.invoicedOn !== null,
        })),
      ),
    });
  }
  // The to-return list is the clients' to-return entries, no more and no fewer.
  const toReturnIds = clients.flatMap(({ entries }) => entries.filter((entry) => entry.status === "to_return"));
  expect(returns.rows.map((entry) => entry.id).sort()).toEqual(toReturnIds.map((entry) => entry.id).sort());
  expect(list.toReturn.count).toBe(returns.rows.length);
  const toReturnTotal = returns.rows.reduce((total, entry) => total + entry.costCents, 0);

  for (const total of [toReturnTotal, ...clients.map(({ owes }) => owes)]) {
    expect(Number.isSafeInteger(total)).toBe(true);
    expect(total).toBeGreaterThanOrEqual(0);
  }
  return { clients, toReturn: { total: toReturnTotal, count: returns.rows.length } };
}

/** What the totals must be for the entries the test believes exist. */
function modelTotals(entries: Entry[]) {
  return {
    clients: clientIds.map((_, index) => {
      const own = entries.filter((entry) => entry.client === index);
      return { owes: sum(own.filter((entry) => entry.status === "kept" && !entry.invoiced)), entries: byId(own) };
    }),
    toReturn: {
      total: sum(entries.filter((entry) => entry.status === "to_return")),
      count: entries.filter((entry) => entry.status === "to_return").length,
    },
  };
}

/** One thing an organizer does. `pick` chooses a purchase (modulo how many there are). */
const step = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ do: fc.constant("add"), client: fc.nat(CLIENTS - 1), cents, status, costStyle }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("add_bad_cost"), client: fc.nat(CLIENTS - 1), cost: badCost }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("set_status"), pick: fc.nat(99), status }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("returned_from_list"), pick: fc.nat(99) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("invoice"),
      client: fc.nat(CLIENTS - 1),
      /** The page's button sends every owed id; otherwise any ids, some of them not owed or another client's. */
      everyOwed: fc.boolean(),
      picks: fc.array(fc.nat(99), { maxLength: 6 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("uninvoice"), pick: fc.nat(99), fromOwnClient: fc.boolean() }) },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constant("edit"), pick: fc.nat(99), cents, status, client: fc.nat(CLIENTS - 1) }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("delete"), pick: fc.nat(99) }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

/** Does the step through the routes and returns the entries the rules say exist afterwards. */
async function take(entries: Entry[], planned: Step): Promise<Entry[]> {
  // "Put back" and "Returned" pick from the purchases their buttons show on, when there are any: a pick from all
  // of them would mostly land on one the step does nothing to.
  const shown =
    planned.do === "uninvoice"
      ? entries.filter((entry) => entry.invoiced)
      : planned.do === "returned_from_list"
        ? entries.filter((entry) => entry.status === "to_return")
        : [];
  const pool = shown.length > 0 ? shown : entries;
  const picked = "pick" in planned && pool.length > 0 ? pool[planned.pick % pool.length]! : null;
  const others = entries.filter((entry) => entry !== picked);

  switch (planned.do) {
    case "add": {
      const path = `/clients/${clientIds[planned.client]!}/purchases/new`;
      const form = purchaseForm(planned, dollars(planned.cents, planned.costStyle));
      const thrown = await thrownBy(() =>
        purchaseNew.action(args(post(path, form), { clientId: clientIds[planned.client]! })),
      );
      expect((thrown as Response).status).toBe(303);
      const known = new Set(entries.map((entry) => entry.id));
      const rows = await db()
        .select({ id: clientPurchase.id })
        .from(clientPurchase)
        .where(eq(clientPurchase.userId, who.id));
      const added = rows.filter((row) => !known.has(row.id));
      expect(added.length).toBe(1);
      return [
        ...entries,
        { id: added[0]!.id, client: planned.client, cents: planned.cents, status: planned.status, invoiced: false },
      ];
    }
    case "add_bad_cost": {
      const path = `/clients/${clientIds[planned.client]!}/purchases/new`;
      const form = purchaseForm({ cents: 0, status: "kept" }, planned.cost);
      const result = await purchaseNew.action(args(post(path, form), { clientId: clientIds[planned.client]! }));
      expect(result).toMatchObject({ init: { status: 400 } });
      return entries;
    }
    case "set_status": {
      if (!picked) return entries;
      await clientAction(picked.client, { intent: "status", purchaseId: picked.id, status: planned.status });
      return [...others, { ...picked, status: planned.status }];
    }
    case "returned_from_list": {
      if (!picked) return entries;
      await toReturn.action(args(post("/to-return", { intent: "returned", purchaseId: picked.id })));
      // The list's button only moves what is on the list.
      return [...others, { ...picked, status: picked.status === "to_return" ? "returned" : picked.status }];
    }
    case "invoice": {
      const owed = (entry: Entry) => entry.client === planned.client && entry.status === "kept" && !entry.invoiced;
      const sent = planned.everyOwed
        ? entries.filter(owed)
        : entries.length > 0
          ? planned.picks.map((pick) => entries[pick % entries.length]!)
          : [];
      const result = await clientAction(planned.client, invoiceForm(sent.map((entry) => entry.id)));
      const marked = new Set(sent.filter(owed));
      expect(result).toMatchObject({
        message:
          marked.size === 0
            ? "Nothing left to mark."
            : `Marked ${marked.size} ${marked.size === 1 ? "item" : "items"} as invoiced.`,
      });
      return entries.map((entry) => (marked.has(entry) ? { ...entry, invoiced: true } : entry));
    }
    case "uninvoice": {
      if (!picked) return entries;
      // Asked for on another client's page, it changes nothing.
      const page = planned.fromOwnClient ? picked.client : (picked.client + 1) % CLIENTS;
      await clientAction(page, { intent: "uninvoice", purchaseId: picked.id });
      return [...others, { ...picked, invoiced: page === picked.client ? false : picked.invoiced }];
    }
    case "edit": {
      if (!picked) return entries;
      const form = { ...purchaseForm(planned), clientId: clientIds[planned.client]! };
      const thrown = await thrownBy(() =>
        purchaseEdit.action(args(post(`/purchases/${picked.id}/edit`, form), { purchaseId: picked.id })),
      );
      expect((thrown as Response).status).toBe(303);
      return [...others, { ...picked, client: planned.client, cents: planned.cents, status: planned.status }];
    }
    case "delete": {
      if (!picked) return entries;
      const thrown = await thrownBy(() =>
        purchaseEdit.action(
          args(post(`/purchases/${picked.id}/edit`, { intent: "delete" }), { purchaseId: picked.id }),
        ),
      );
      expect((thrown as Response).status).toBe(303);
      return others;
    }
  }
}

const plannedEntry = fc.record({ client: fc.nat(CLIENTS - 1), cents, status, invoiced: fc.boolean() });

describe("ledger total properties", () => {
  it(
    "shows totals that equal the sum of their entries, and are never negative, after anything an organizer does",
    async () => {
      await fc.assert(
        fc.asyncProperty(
          // A ledger already in use (some of it invoiced), then what the organizer does next.
          fc.array(plannedEntry, { maxLength: 6 }),
          fc.array(step, { minLength: 1, maxLength: 12 }),
          async (existing, steps) => {
            await freshLedger();
            let entries = await insertEntries(existing);
            expect(await shownTotals()).toEqual(modelTotals(entries));
            for (const [index, planned] of steps.entries()) {
              entries = await take(entries, planned);
              expect(await shownTotals(), `after step ${index} (${planned.do})`).toEqual(modelTotals(entries));
            }
          },
        ),
        propertyRun(30),
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "restores every total when marking invoiced or returned is undone",
    async () => {
      const undoable = fc.oneof(
        // "Mark as invoiced" on a client's page, then "put back" on each purchase it marked.
        fc.record({ do: fc.constant("invoice"), client: fc.nat(CLIENTS - 1) }),
        // The status picker to any status, then back to what it was.
        fc.record({ do: fc.constant("set_status"), pick: fc.nat(99), status }),
        // "Returned" on the to-return list, then the status picker back to "To return".
        fc.record({ do: fc.constant("returned_from_list"), pick: fc.nat(99) }),
      );
      await fc.assert(
        fc.asyncProperty(fc.array(plannedEntry, { minLength: 1, maxLength: 12 }), undoable, async (planned, change) => {
          await freshLedger();
          const entries = await insertEntries(planned);
          const before = await shownTotals();
          expect(before).toEqual(modelTotals(entries));

          if (change.do === "invoice") {
            const owed = entries.filter(
              (entry) => entry.client === change.client && entry.status === "kept" && !entry.invoiced,
            );
            await clientAction(change.client, invoiceForm(owed.map((entry) => entry.id)));
            const marked = await shownTotals();
            // Everything owed was invoiced: the client owes nothing, and nothing else moved.
            expect(marked.clients[change.client]!.owes).toBe(0);
            expect(marked.toReturn).toEqual(before.toReturn);
            for (const entry of owed) await clientAction(change.client, { intent: "uninvoice", purchaseId: entry.id });
          } else {
            const picked = entries[change.pick % entries.length]!;
            if (change.do === "returned_from_list" && picked.status !== "to_return") return;
            if (change.do === "set_status") {
              await clientAction(picked.client, { intent: "status", purchaseId: picked.id, status: change.status });
            } else {
              await toReturn.action(args(post("/to-return", { intent: "returned", purchaseId: picked.id })));
              const returned = await shownTotals();
              expect(returned.toReturn.total).toBe(before.toReturn.total - picked.cents);
            }
            await clientAction(picked.client, { intent: "status", purchaseId: picked.id, status: picked.status });
          }

          expect(await shownTotals()).toEqual(before);
        }),
        propertyRun(40),
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "marks the same purchases as invoiced in one call as in several",
    async () => {
      /** How the ids are split into calls: the size of each call in turn, the last size repeating. */
      const callSizes = fc.array(fc.integer({ min: 1, max: 120 }), { minLength: 1, maxLength: 8 });
      /** A purchase, and where its id goes in the order the ids are sent. */
      const keyed = fc.record({ client: fc.constant(0), cents, status, invoiced: fc.boolean(), key: fc.nat(999) });
      const manyEntries = fc.oneof(
        fc.array(keyed, { maxLength: 20 }),
        // More than one statement's worth: D1 binds at most 100 values a statement.
        fc.array(keyed, { minLength: 81, maxLength: 220 }),
      );
      await fc.assert(
        fc.asyncProperty(manyEntries, callSizes, async (planned, sizes) => {
          await freshLedger();
          // The same purchases twice: client 0 gets one call, client 1 gets several.
          const once = await insertEntries(planned.map((entry) => ({ ...entry, client: 0 })));
          const split = await insertEntries(planned.map((entry) => ({ ...entry, client: 1 })));
          // The ids in any order, with a few sent twice, as a page reloaded mid-click might.
          const shuffled = planned.map((_, index) => index).sort((a, b) => planned[a]!.key - planned[b]!.key || a - b);
          const sent = [...shuffled, ...shuffled.slice(0, 3)];

          const single = await clientAction(0, invoiceForm(sent.map((index) => once[index]!.id)));
          const expected = planned.filter((entry) => entry.status === "kept" && !entry.invoiced).length;
          expect(single).toMatchObject({
            message:
              expected === 0
                ? "Nothing left to mark."
                : `Marked ${expected} ${expected === 1 ? "item" : "items"} as invoiced.`,
          });

          for (let start = 0, call = 0; start < sent.length; call += 1) {
            const size = sizes[Math.min(call, sizes.length - 1)]!;
            await clientAction(1, invoiceForm(sent.slice(start, start + size).map((index) => split[index]!.id)));
            start += size;
          }

          const rows = await db()
            .select({ id: clientPurchase.id, invoicedOn: clientPurchase.invoicedOn })
            .from(clientPurchase)
            .where(eq(clientPurchase.userId, who.id));
          const invoiced = new Map(rows.map((row) => [row.id, row.invoicedOn !== null]));
          const flags = (entries: Entry[]) => entries.map((entry) => invoiced.get(entry.id));
          expect(flags(split)).toEqual(flags(once));
          // And both are what the rule says: invoiced before, or kept.
          expect(flags(once)).toEqual(planned.map((entry) => entry.invoiced || entry.status === "kept"));
          const totals = await shownTotals();
          expect(totals.clients[0]!.owes).toBe(0);
          expect(totals.clients[1]!.owes).toBe(0);
        }),
        propertyRun(12),
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "exports every amount to the cent: the CSV file, read back, has each purchase's cost",
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.array(plannedEntry, { minLength: 1, maxLength: 25 }), async (planned) => {
          await freshLedger();
          const entries = await insertEntries(planned);
          const response = await exportCsv.loader(args(get("/account/export.csv", who.cookie)));
          const records: string[][] = parse(await response.text(), { bom: true, relax_column_count: true });

          // The file is a section per table: its name on a line of its own, a header row, then its rows.
          const start = records.findIndex((record) => record.length === 1 && record[0] === "client_purchase");
          expect(start).toBeGreaterThanOrEqual(0);
          const header = records[start + 1]!;
          const [id, cost] = [header.indexOf("id"), header.indexOf("cost_cents")];
          expect(Math.min(id, cost)).toBeGreaterThanOrEqual(0);
          const exported = records
            .slice(start + 2, start + 2 + entries.length)
            .map((record) => ({ id: record[id]!, cost: record[cost]! }));

          // Cents as plain digits: no decimal point, exponent or thousands separator to lose a cent in.
          expect(byId(exported)).toEqual(byId(entries.map((entry) => ({ id: entry.id, cost: String(entry.cents) }))));
          expect(exported.reduce((total, row) => total + Number(row.cost), 0)).toBe(sum(entries));
        }),
        propertyRun(25),
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

describe("cost properties", () => {
  it("reads dollars and cents as exactly that many cents, however they are typed", () => {
    fc.assert(
      fc.property(cents, costStyle, (amount, style) => {
        expect(parseCostCents(dollars(amount, style))).toBe(amount);
      }),
      propertyRun(2000),
    );
  });

  it("shows a cost in the edit form as text that reads back to the same cents", () => {
    fc.assert(
      fc.property(cents, (amount) => {
        expect(centsToInput(amount)).toBe(dollars(amount));
        expect(parseCostCents(centsToInput(amount))).toBe(amount);
      }),
      propertyRun(2000),
    );
  });

  it("never reads any text as a negative or fractional number of cents", () => {
    const text = fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.string({ unit: fc.constantFrom(..."0123456789.,-+$e "), maxLength: 12 }),
      fc.double({ noNaN: true }).map(String),
      badCost,
    );
    fc.assert(
      fc.property(text, (input) => {
        const parsed = parseCostCents(input);
        if (parsed === null) return;
        expect(Number.isSafeInteger(parsed)).toBe(true);
        expect(parsed).toBeGreaterThanOrEqual(0);
        // And it is the amount that was typed: its digits as dollars and cents, in exact integer arithmetic.
        const [whole = "", fraction = ""] = input.replace(/[$,\s]/g, "").split(".");
        expect(BigInt(parsed)).toBe(BigInt(whole || "0") * 100n + BigInt(fraction.padEnd(2, "0")));
      }),
      propertyRun(3000),
    );
  });
});
