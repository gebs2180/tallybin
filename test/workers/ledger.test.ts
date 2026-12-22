/** The ledger: clients, purchases, the two lists and the totals. Isolation is in data-isolation.test.ts. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { card, client, clientPurchase } from "~/db/schema";
import { CardLabel, hasLongDigitRun, invoiceText, isCalendarDay, parseCostCents, PurchaseInput } from "~/lib/ledger";
import { localToday, utcToday } from "~/lib/ledger.server";
import * as cards from "~/routes/cards";
import * as clientPage from "~/routes/client";
import * as dashboard from "~/routes/dashboard";
import * as purchaseEdit from "~/routes/purchase-edit";
import * as purchaseNew from "~/routes/purchase-new";
import * as toReturn from "~/routes/to-return";

import { createAppContext, createSignedInUser, get, post, routeArgs, thrownBy } from "./helpers";

function args(request: Request, params: Record<string, string> = {}) {
  return { ...routeArgs(request, createAppContext().context), params } as never;
}

const fields = (overrides: Record<string, string> = {}) => ({
  intent: "save",
  item: "6 clear pantry bins",
  store: "A container store",
  cost: "89.94",
  card: "Visa ··4821",
  boughtOn: "2026-12-08",
  status: "undecided",
  returnBy: "",
  returnedOn: "",
  ...overrides,
});

let count = 0;
async function organizerWithClient() {
  const who = await createSignedInUser(`ledger-${++count}-${crypto.randomUUID()}@example.test`);
  const thrown = (await thrownBy(() =>
    dashboard.action(
      args(post("/dashboard", { intent: "add-client", label: "Client 14", project: "Pantry + mudroom" }, who.cookie)),
    ),
  )) as Response;
  expect(thrown.status).toBe(303);
  const clientId = thrown.headers.get("Location")?.replace("/clients/", "") ?? "";
  return { ...who, clientId };
}

async function logPurchase(who: { cookie: string; clientId: string }, overrides: Record<string, string> = {}) {
  const path = `/clients/${who.clientId}/purchases/new`;
  const thrown = await thrownBy(() =>
    purchaseNew.action(args(post(path, fields(overrides), who.cookie), { clientId: who.clientId })),
  );
  expect((thrown as Response).status).toBe(303);
  const { app } = createAppContext();
  const rows = await app.db
    .select()
    .from(clientPurchase)
    .where(eq(clientPurchase.clientId, who.clientId))
    .orderBy(clientPurchase.createdAt);
  const row = rows.at(-1);
  if (!row) throw new Error("purchase not saved");
  return row;
}

const page = (who: { cookie: string; clientId: string }) =>
  clientPage.loader(args(get(`/clients/${who.clientId}`, who.cookie), { clientId: who.clientId }));

const act = (who: { cookie: string; clientId: string }, form: Record<string, string> | URLSearchParams) =>
  clientPage.action(
    args(
      new Request(`http://localhost:5173/clients/${who.clientId}`, {
        method: "POST",
        body: form instanceof URLSearchParams ? form : new URLSearchParams(form),
        headers: { Cookie: who.cookie, Origin: "http://localhost:5173" },
      }),
      { clientId: who.clientId },
    ),
  );

describe("card labels", () => {
  it("refuse more than four digits in a row, even split by spaces, dashes or dots", () => {
    for (const label of ["Visa ··4821", "Amex 1007", "Chase Sapphire", "Card 12/26", "Visa 4821 exp 12"]) {
      expect(hasLongDigitRun(label), label).toBe(false);
      expect(CardLabel.safeParse(label).success, label).toBe(true);
    }
    for (const label of [
      "4111111111111111",
      "4111 1111 1111 1111",
      "4111-1111-1111-1111",
      "Visa 48210",
      "1.2.3.4.5",
      "4111/1111/1111/1111",
      "4111_1111,1111",
      "４１１１１",
    ]) {
      expect(hasLongDigitRun(label), label).toBe(true);
      expect(CardLabel.safeParse(label).success, label).toBe(false);
    }
  });

  it("are refused on a purchase, and nothing is saved", async () => {
    const who = await organizerWithClient();
    const result = await purchaseNew.action(
      args(post(`/clients/${who.clientId}/purchases/new`, fields({ card: "4242 4242 4242 4242" }), who.cookie), {
        clientId: who.clientId,
      }),
    );
    expect(result).toMatchObject({
      init: { status: 400 },
      data: { errors: { card: expect.stringContaining("four digits") as unknown } },
    });
    const { app } = createAppContext();
    expect(await app.db.select().from(clientPurchase).where(eq(clientPurchase.clientId, who.clientId))).toEqual([]);
    expect(await app.db.select().from(card).where(eq(card.userId, who.id))).toEqual([]);
  });

  it("are refused on rename", async () => {
    const who = await organizerWithClient();
    await logPurchase(who);
    const { cards: list } = await cards.loader(args(get("/cards", who.cookie)));
    const cardId = list[0]?.id ?? "";
    const result = await cards.action(
      args(post("/cards", { intent: "rename", cardId, label: "Visa 4821 1234" }, who.cookie)),
    );
    expect(result).toMatchObject({ init: { status: 400 } });
    expect((await cards.loader(args(get("/cards", who.cookie)))).cards[0]?.label).toBe("Visa ··4821");
  });
});

describe("purchase input", () => {
  it("reads costs as cents", () => {
    expect(parseCostCents("89.94")).toBe(8994);
    expect(parseCostCents("$1,299")).toBe(129_900);
    expect(parseCostCents("12.5")).toBe(1250);
    expect(parseCostCents(".99")).toBe(99);
    expect(parseCostCents("0")).toBe(0);
    for (const bad of ["", "-5", "1.999", "abc", "1e3", "12.3.4"]) expect(parseCostCents(bad), bad).toBeNull();
  });

  it("takes a comma only between thousands, so a decimal comma isn't read as a hundred times the cost", () => {
    expect(parseCostCents("1,299.50")).toBe(129_950);
    expect(parseCostCents("$100,000")).toBe(10_000_000);
    for (const bad of ["89,94", "1,5", "1,29", "1,2,3", "1299,00", "12,34.56", ",99", "1,000,", "1,2999"]) {
      expect(parseCostCents(bad), bad).toBeNull();
    }
  });

  it("checks days and drops a returned-on day unless it went back", () => {
    expect(isCalendarDay("2026-02-29")).toBe(false);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    const parsed = PurchaseInput.parse({ ...fields({ status: "kept", returnedOn: "2026-12-09" }), cost: "1" });
    expect(parsed.returnedOn).toBeNull();
    expect(PurchaseInput.safeParse({ ...fields(), boughtOn: "12/08/2026" }).success).toBe(false);
    expect(PurchaseInput.safeParse({ ...fields(), cost: "100001" }).success).toBe(false);
    expect(PurchaseInput.safeParse({ ...fields(), status: "refunded" }).success).toBe(false);
  });

  it("takes the device's day only within a day of UTC's", () => {
    const now = Date.UTC(2026, 11, 19, 2);
    expect(localToday("2026-12-18", now)).toBe("2026-12-18");
    expect(localToday("2026-12-20", now)).toBe("2026-12-20");
    expect(localToday("2026-12-25", now)).toBe("2026-12-19");
    expect(localToday("junk", now)).toBe("2026-12-19");
  });
});

describe("a client's ledger", () => {
  it("logs purchases, reuses cards by name and lets 'save and log another' stay on the form", async () => {
    const who = await organizerWithClient();
    await logPurchase(who);
    const again = await purchaseNew.action(
      args(
        post(
          `/clients/${who.clientId}/purchases/new`,
          fields({ intent: "save-another", card: "visa ··4821" }),
          who.cookie,
        ),
        {
          clientId: who.clientId,
        },
      ),
    );
    expect(again).toMatchObject({ ok: true, savedAnother: expect.any(Number) as unknown });
    const { app } = createAppContext();
    expect(await app.db.select().from(card).where(eq(card.userId, who.id))).toHaveLength(1);
    const view = await page(who);
    expect(view.purchases).toHaveLength(2);
    expect(view.purchases[0]).toMatchObject({ item: "6 clear pantry bins", card: "Visa ··4821", costCents: 8994 });
  });

  it("totals what the client owes and marks only the listed items as invoiced", async () => {
    const who = await organizerWithClient();
    const bins = await logPurchase(who, { status: "kept", cost: "89.94" });
    const turntables = await logPurchase(who, { status: "kept", cost: "31.98" });
    await logPurchase(who, { status: "to_return", cost: "55.96", returnBy: "2026-12-20" });
    await logPurchase(who, { status: "undecided", cost: "10" });

    const before = await dashboard.loader(args(get("/dashboard", who.cookie)));
    expect(before.clients.find((row) => row.id === who.clientId)).toMatchObject({
      purchases: 4,
      toReturn: 1,
      owesCents: 8994 + 3198,
    });

    // Only the bins were on the page when "Mark as invoiced" was pressed.
    const marked = await act(who, { intent: "invoice", purchaseId: bins.id, today: utcToday() });
    expect(marked).toMatchObject({ ok: true, message: "Marked 1 item as invoiced." });
    const after = await dashboard.loader(args(get("/dashboard", who.cookie)));
    expect(after.clients.find((row) => row.id === who.clientId)?.owesCents).toBe(3198);
    const { app } = createAppContext();
    const rows = await app.db.select().from(clientPurchase).where(eq(clientPurchase.clientId, who.clientId));
    expect(rows.find((row) => row.id === turntables.id)?.invoicedOn).toBeNull();
    expect(rows.find((row) => row.id === bins.id)?.invoicedOn).toBe(utcToday());

    // Undo puts it back.
    await act(who, { intent: "uninvoice", purchaseId: bins.id });
    const undone = await dashboard.loader(args(get("/dashboard", who.cookie)));
    expect(undone.clients.find((row) => row.id === who.clientId)?.owesCents).toBe(8994 + 3198);
  });

  it("marks more items as invoiced than D1 binds in one statement", async () => {
    const who = await organizerWithClient();
    const { app } = createAppContext();
    const rows = Array.from({ length: 130 }, () => ({
      id: crypto.randomUUID(),
      userId: who.id,
      clientId: who.clientId,
      item: "Bin",
      costCents: 100,
      boughtOn: "2026-12-08",
      status: "kept" as const,
    }));
    for (let i = 0; i < rows.length; i += 5) await app.db.insert(clientPurchase).values(rows.slice(i, i + 5));
    const form = new URLSearchParams({ intent: "invoice", today: utcToday() });
    for (const row of rows) form.append("purchaseId", row.id);
    expect(await act(who, form)).toMatchObject({ ok: true, message: "Marked 130 items as invoiced." });
  });

  it("counts every purchase, however many there are, on every page that totals them", async () => {
    const who = await organizerWithClient();
    const { app } = createAppContext();
    const rows = Array.from({ length: 1010 }, (_, index) => ({
      id: crypto.randomUUID(),
      userId: who.id,
      clientId: who.clientId,
      item: "Bin",
      costCents: 100,
      boughtOn: "2026-12-08",
      status: index < 505 ? ("kept" as const) : ("to_return" as const),
    }));
    const statements = Array.from({ length: Math.ceil(rows.length / 5) }, (_, index) =>
      app.db.insert(clientPurchase).values(rows.slice(index * 5, index * 5 + 5)),
    );
    await app.db.batch(statements as [(typeof statements)[number]]);

    const list = await dashboard.loader(args(get("/dashboard", who.cookie)));
    expect(list.clients.find((row) => row.id === who.clientId)).toMatchObject({ purchases: 1010, owesCents: 50_500 });
    expect(list.toReturn.count).toBe(505);
    expect((await toReturn.loader(args(get("/to-return", who.cookie)))).rows).toHaveLength(505);

    const shown = await page(who);
    expect(shown.purchases).toHaveLength(1010);
    const form = new URLSearchParams({ intent: "invoice", today: utcToday() });
    for (const row of shown.purchases) if (row.status === "kept") form.append("purchaseId", row.id);
    expect(await act(who, form)).toMatchObject({ ok: true, message: "Marked 505 items as invoiced." });
  });

  it("gives the invoice text one line per kept item and the total", () => {
    const text = invoiceText(
      "Client 14 · Pantry + mudroom",
      [
        { item: "6 clear pantry bins", store: "A store", boughtOn: "2026-12-08", costCents: 8994 },
        { item: "Label tape", store: "", boughtOn: "2025-12-08", costCents: 1899 },
      ],
      "2026-12-19",
    );
    expect(text).toBe(
      [
        "Product for Client 14 · Pantry + mudroom",
        "6 clear pantry bins (A store, Dec 8): $89.94",
        "Label tape (Dec 8, 2025): $18.99",
        "Total: $108.93",
      ].join("\n"),
    );
  });

  it("dates a return when the status changes, and clears it when it changes back", async () => {
    const who = await organizerWithClient();
    const row = await logPurchase(who, { status: "to_return" });
    await act(who, { intent: "status", purchaseId: row.id, status: "returned", today: "2026-12-19" });
    const { app } = createAppContext();
    const read = () => app.db.select().from(clientPurchase).where(eq(clientPurchase.id, row.id)).get();
    // The device's day is used only when it's within a day of UTC's.
    expect((await read())?.returnedOn).toBe(localToday("2026-12-19"));
    await act(who, { intent: "status", purchaseId: row.id, status: "kept", today: "2026-12-19" });
    expect(await read()).toMatchObject({ status: "kept", returnedOn: null });
    const bad = await act(who, { intent: "status", purchaseId: row.id, status: "lost" });
    expect(bad).toMatchObject({ init: { status: 400 } });
  });

  it("edits a purchase and moves it to another of the organizer's clients", async () => {
    const who = await organizerWithClient();
    const row = await logPurchase(who);
    const { app } = createAppContext();
    const otherId = crypto.randomUUID();
    await app.db.insert(client).values({ id: otherId, userId: who.id, label: "Client 15" });
    const thrown = (await thrownBy(() =>
      purchaseEdit.action(
        args(post(`/purchases/${row.id}`, fields({ clientId: otherId, cost: "12", status: "kept" }), who.cookie), {
          purchaseId: row.id,
        }),
      ),
    )) as Response;
    expect(thrown.headers.get("Location")).toBe(`/clients/${otherId}`);
    expect(await app.db.select().from(clientPurchase).where(eq(clientPurchase.id, row.id)).get()).toMatchObject({
      clientId: otherId,
      costCents: 1200,
      status: "kept",
    });
  });

  it("offers a purchase's clients with their projects, so two projects for one client can be told apart", async () => {
    const who = await organizerWithClient();
    const row = await logPurchase(who);
    const { app } = createAppContext();
    await app.db.insert(client).values({ userId: who.id, label: "Client 14", project: "Garage" });
    const shown = await purchaseEdit.loader(args(get(`/purchases/${row.id}`, who.cookie), { purchaseId: row.id }));
    expect(shown.clients.map((option) => option.name)).toEqual(["Client 14 · Garage", "Client 14 · Pantry + mudroom"]);
  });

  it("deletes a card without losing its purchases, and a client with its purchases", async () => {
    const who = await organizerWithClient();
    const row = await logPurchase(who);
    const { app } = createAppContext();
    await cards.action(args(post("/cards", { intent: "delete", cardId: row.cardId ?? "" }, who.cookie)));
    expect((await app.db.select().from(clientPurchase).where(eq(clientPurchase.id, row.id)).get())?.cardId).toBeNull();

    const refused = await act(who, { intent: "delete-client" });
    expect(refused).toMatchObject({ init: { status: 400 } });
    const thrown = (await thrownBy(() => act(who, { intent: "delete-client", confirm: "yes" }))) as Response;
    expect(thrown.headers.get("Location")).toBe("/dashboard");
    expect(await app.db.select().from(clientPurchase).where(eq(clientPurchase.id, row.id)).get()).toBeUndefined();
  });

  it("archives a client without losing anything", async () => {
    const who = await organizerWithClient();
    await logPurchase(who, { status: "to_return" });
    await act(who, { intent: "archive" });
    const view = await dashboard.loader(args(get("/dashboard", who.cookie)));
    expect(view.clients.find((row) => row.id === who.clientId)?.archived).toBe(true);
    expect(view.toReturn.count).toBe(1);
  });
});

describe("the return list", () => {
  it("lists every client's returns, soonest return-by day first, those without one last", async () => {
    const who = await organizerWithClient();
    const second = (await thrownBy(() =>
      dashboard.action(args(post("/dashboard", { intent: "add-client", label: "Client 15", project: "" }, who.cookie))),
    )) as Response;
    const other = { ...who, clientId: second.headers.get("Location")?.replace("/clients/", "") ?? "" };

    await logPurchase(who, { item: "no day", status: "to_return" });
    await logPurchase(other, { item: "Jan 6", status: "to_return", returnBy: "2027-01-06" });
    await logPurchase(who, { item: "Dec 20", status: "to_return", returnBy: "2026-12-20" });
    await logPurchase(who, { item: "kept", status: "kept", returnBy: "2026-12-01" });

    const list = await toReturn.loader(args(get("/to-return", who.cookie)));
    expect(list.rows.map((row) => row.item)).toEqual(["Dec 20", "Jan 6", "no day"]);
    expect(list.rows.map((row) => row.client)).toEqual(["Client 14", "Client 15", "Client 14"]);

    const first = list.rows[0];
    await toReturn.action(
      args(post("/to-return", { intent: "returned", purchaseId: first?.id ?? "", today: utcToday() }, who.cookie)),
    );
    const after = await toReturn.loader(args(get("/to-return", who.cookie)));
    expect(after.rows.map((row) => row.item)).toEqual(["Jan 6", "no day"]);
  });
});
