/** The first version's "always in" items beyond the ledger: sample data, the feedback box, privacy and terms. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { ownedBy } from "~/db/owned.server";
import { card, client, clientPurchase, feedback, user } from "~/db/schema";
import { createAuth } from "~/lib/auth-config.server";
import type { EmailMessage } from "~/lib/email.server";
import { listClients } from "~/lib/ledger.server";
import { addSampleData, clearSampleData, hasSampleData, SAMPLE_CARDS } from "~/lib/sample-data.server";
import { usageCounts } from "~/lib/usage.server";
import * as dashboard from "~/routes/dashboard";
import * as feedbackRoute from "~/routes/feedback";
import Privacy from "~/routes/privacy";
import Terms from "~/routes/terms";

import { APP_URL, cookiesOf, createAppContext, createSignedInUser, get, post, routeArgs, testEnv } from "./helpers";

function args(request: Request) {
  const { context, app } = createAppContext();
  const pending: Promise<unknown>[] = [];
  app.ctx = { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) } as unknown as ExecutionContext;
  return { args: routeArgs(request, context) as never, settle: () => Promise.all(pending) };
}

let count = 0;
const newUser = () => createSignedInUser(`first-version-${++count}-${crypto.randomUUID()}@example.test`);

describe("sample data", () => {
  it("is added when the address is confirmed, and only then", async () => {
    const { app } = createAppContext(testEnv());
    const sent: EmailMessage[] = [];
    const pending: Promise<unknown>[] = [];
    const auth = createAuth({
      db: app.db,
      config: app.config,
      mailer: { send: (message) => Promise.resolve(void sent.push(message)) },
      waitUntil: (promise) => void pending.push(promise),
      appName: "Test App",
    });
    const email = `sample-${crypto.randomUUID()}@example.test`;
    const signUp = await auth.handler(
      new Request(`${APP_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: APP_URL, "CF-Connecting-IP": "198.51.100.77" },
        body: JSON.stringify({ name: "Organizer", email, password: `long-enough-password-${email}` }),
      }),
    );
    expect(signUp.status).toBe(200);
    await Promise.all(pending);
    const row = await app.db.select({ id: user.id }).from(user).where(eq(user.email, email)).get();
    const userId = row?.id ?? "";
    expect(await hasSampleData(ownedBy(app.db, userId))).toBe(false);

    const link = new URL(/(http\S+verify-email\S+)/.exec(sent[0]?.text ?? "")?.[1] ?? "");
    await auth.handler(get(`${link.pathname}${link.search}`, cookiesOf(signUp)));
    await Promise.all(pending);
    const clients = await listClients(ownedBy(app.db, userId));
    expect(clients).toHaveLength(1);
    expect(clients[0]).toMatchObject({ sample: true, purchases: 6, toReturn: 2, owesCents: 8994 + 3198 + 1899 });

    // Confirming again adds nothing more.
    await auth.handler(get(`${link.pathname}${link.search}`, cookiesOf(signUp)));
    expect(await listClients(ownedBy(app.db, userId))).toHaveLength(1);
  });

  it("is never added to an account that already has clients", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    await ownedBy(app.db, someone.id).insert(client, { label: "Real client" });
    await addSampleData(app.db, someone.id);
    expect(await hasSampleData(ownedBy(app.db, someone.id))).toBe(false);
  });

  it("isn't counted as use", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    const before = await usageCounts(app.db);
    await addSampleData(app.db, someone.id);
    const after = await usageCounts(app.db);
    expect(after.tables).toEqual(before.tables);
    expect(after.realPurchaseWithin14Days).toBe(before.realPurchaseWithin14Days);

    // A real purchase on the sample client counts.
    const sampleClient = (await listClients(ownedBy(app.db, someone.id)))[0];
    await ownedBy(app.db, someone.id).insert(clientPurchase, {
      clientId: sampleClient?.id ?? "",
      item: "Real bins",
      costCents: 500,
      boughtOn: "2026-12-19",
    });
    const real = await usageCounts(app.db);
    expect(real.realPurchaseWithin14Days - before.realPurchaseWithin14Days).toBe(1);
    expect(real.tables.find((row) => row.table === "client_purchase")?.rows).toBe(
      (before.tables.find((row) => row.table === "client_purchase")?.rows ?? 0) + 1,
    );
  });

  it("counts a real purchase toward the pass mark only within 14 days of the account", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    const before = await usageCounts(app.db);
    const clientId = crypto.randomUUID();
    await ownedBy(app.db, someone.id).insert(client, { id: clientId, label: "Late client" });
    const created = (await app.db.select({ at: user.createdAt }).from(user).where(eq(user.id, someone.id)).get())?.at;
    await ownedBy(app.db, someone.id).insert(clientPurchase, {
      clientId,
      item: "Late bins",
      costCents: 500,
      boughtOn: "2026-12-19",
      createdAt: new Date((created?.getTime() ?? 0) + 15 * 24 * 60 * 60 * 1000),
    });
    expect((await usageCounts(app.db)).realPurchaseWithin14Days).toBe(before.realPurchaseWithin14Days);
  });

  it("clears, keeping a sample client or card that a real purchase uses", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    const mine = ownedBy(app.db, someone.id);
    await addSampleData(app.db, someone.id);
    const sampleClient = (await listClients(mine))[0]?.id ?? "";
    const sampleCards = await mine.select(card, { id: card.id, label: card.label });
    const realClient = crypto.randomUUID();
    await mine.insert(client, { id: realClient, label: "Real client" });
    await mine.insert(clientPurchase, {
      clientId: realClient,
      item: "Real bins",
      costCents: 500,
      boughtOn: "2026-12-19",
      cardId: sampleCards[0]?.id ?? null,
    });

    const result = await dashboard.action(
      routeArgs(post("/dashboard", { intent: "clear-sample" }, someone.cookie), createAppContext().context),
    );
    expect(result).toMatchObject({ intent: "clear-sample" });
    expect(await mine.select(clientPurchase, { item: clientPurchase.item })).toEqual([{ item: "Real bins" }]);
    expect((await mine.select(client, { id: client.id })).map((row) => row.id)).toEqual([realClient]);
    expect(await mine.select(card, { id: card.id, sample: card.sample })).toEqual([
      { id: sampleCards[0]?.id, sample: false },
    ]);
    expect(await hasSampleData(mine)).toBe(false);
    expect(sampleClient).not.toBe("");

    // Running it again changes nothing.
    await clearSampleData(app.db, someone.id);
    expect(await mine.select(clientPurchase, { item: clientPurchase.item })).toHaveLength(1);
  });

  it("keeps the sample client a real purchase uses, as the user's own", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    const mine = ownedBy(app.db, someone.id);
    await addSampleData(app.db, someone.id);
    const sampleClient = (await listClients(mine))[0]?.id ?? "";
    await mine.insert(clientPurchase, {
      clientId: sampleClient,
      item: "Real bins",
      costCents: 500,
      boughtOn: "2026-12-19",
    });
    await clearSampleData(app.db, someone.id);
    expect(await mine.select(client, { id: client.id, sample: client.sample })).toEqual([
      { id: sampleClient, sample: false },
    ]);
    expect(await hasSampleData(mine)).toBe(false);
  });

  /** A new account with the sample data and one client of its own. */
  async function withRealClient() {
    const someone = await newUser();
    const { app } = createAppContext();
    const mine = ownedBy(app.db, someone.id);
    await addSampleData(app.db, someone.id);
    const sampleClient = (await listClients(mine))[0]?.id ?? "";
    const realClient = crypto.randomUUID();
    await mine.insert(client, { id: realClient, label: "Real client" });
    const move = (item: string, changes: Partial<typeof clientPurchase.$inferInsert> = {}) =>
      mine.update(clientPurchase, { ...changes, clientId: realClient }, eq(clientPurchase.item, item));
    return { someone, db: app.db, mine, sampleClient, realClient, move };
  }

  it("keeps sample purchases moved to a real client, whatever their status, unchanged", async () => {
    const { someone, db, mine, realClient, move } = await withRealClient();
    await move("6 clear pantry bins", { item: "Real bins", costCents: 12_345 });
    await move("2 turntables, 11 in", { invoicedOn: "2026-12-20" });
    await move("4 wire baskets");
    await move("3 shoe racks", { status: "returned", returnedOn: "2026-12-21" });
    await move("Drawer dividers");
    const moved = () =>
      mine
        .select(
          clientPurchase,
          {
            id: clientPurchase.id,
            clientId: clientPurchase.clientId,
            item: clientPurchase.item,
            store: clientPurchase.store,
            costCents: clientPurchase.costCents,
            cardId: clientPurchase.cardId,
            boughtOn: clientPurchase.boughtOn,
            status: clientPurchase.status,
            returnBy: clientPurchase.returnBy,
            returnedOn: clientPurchase.returnedOn,
            invoicedOn: clientPurchase.invoicedOn,
          },
          eq(clientPurchase.clientId, realClient),
        )
        .orderBy(clientPurchase.id);
    const before = await moved();
    expect(before).toHaveLength(5);
    const realBefore = (await usageCounts(db)).realPurchaseWithin14Days;

    await clearSampleData(db, someone.id);

    expect(await moved()).toEqual(before);
    // "Label tape, 2 rolls" stayed on the sample client, so it went with it.
    expect(await mine.select(clientPurchase, { id: clientPurchase.id })).toHaveLength(5);
    // Nobody logged them, so they don't count towards the pass mark.
    expect((await usageCounts(db)).realPurchaseWithin14Days).toBe(realBefore);
    expect(await listClients(mine)).toMatchObject([{ id: realClient, purchases: 5, toReturn: 1, owesCents: 12_345 }]);
    // Both cards are on a moved purchase: they stay, as the user's own.
    const cards = await mine.select(card, { label: card.label, sample: card.sample }).orderBy(card.label);
    expect(cards).toEqual([...SAMPLE_CARDS].sort().map((label) => ({ label, sample: false })));
    expect(await hasSampleData(mine)).toBe(false);

    // Running it again changes nothing.
    await clearSampleData(db, someone.id);
    expect(await moved()).toEqual(before);
  });

  it("removes the sample card no kept purchase uses", async () => {
    const { someone, db, mine, move } = await withRealClient();
    await move("6 clear pantry bins");
    await clearSampleData(db, someone.id);
    expect(await mine.select(card, { label: card.label })).toEqual([{ label: SAMPLE_CARDS[0] }]);
  });

  it("keeps a moved purchase and a sample client that holds a real one, and removes the sample rest", async () => {
    const { someone, db, mine, sampleClient, realClient, move } = await withRealClient();
    await move("6 clear pantry bins");
    await mine.insert(clientPurchase, {
      clientId: sampleClient,
      item: "Real basket",
      costCents: 1200,
      boughtOn: "2026-12-19",
    });
    await clearSampleData(db, someone.id);
    const rows = await mine
      .select(clientPurchase, { item: clientPurchase.item, clientId: clientPurchase.clientId })
      .orderBy(clientPurchase.item);
    expect(rows).toEqual([
      { item: "6 clear pantry bins", clientId: realClient },
      { item: "Real basket", clientId: sampleClient },
    ]);
    expect((await listClients(mine)).map((row) => row.sample)).toEqual([false, false]);
  });

  it("isn't left when only a moved purchase is: the sample client was deleted by hand", async () => {
    const { someone, db, mine, sampleClient, move } = await withRealClient();
    await move("6 clear pantry bins");
    await mine.delete(client, eq(client.id, sampleClient));
    expect(await hasSampleData(mine)).toBe(false);
    // A click on a page loaded before that still keeps it.
    await clearSampleData(db, someone.id);
    expect(await mine.select(clientPurchase, { item: clientPurchase.item })).toEqual([{ item: "6 clear pantry bins" }]);
  });

  it("clears only the caller's own sample data", async () => {
    const { someone, db } = await withRealClient();
    const other = await newUser();
    await addSampleData(db, other.id);
    await clearSampleData(db, someone.id);
    expect(await listClients(ownedBy(db, other.id))).toMatchObject([{ sample: true, purchases: 6 }]);
    expect(await ownedBy(db, other.id).select(card, { sample: card.sample })).toEqual([
      { sample: true },
      { sample: true },
    ]);
  });

  it("shows a notice on the client list while it's there", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    await addSampleData(app.db, someone.id);
    const view = await dashboard.loader(routeArgs(get("/dashboard", someone.cookie), createAppContext().context));
    expect(view.sample).toBe(true);
    await clearSampleData(app.db, someone.id);
    const after = await dashboard.loader(routeArgs(get("/dashboard", someone.cookie), createAppContext().context));
    expect(after.sample).toBe(false);
  });
});

describe("feedback", () => {
  it("is saved and emailed to the owner, with the sender's address", async () => {
    const someone = await newUser();
    const { args: routeArguments, settle } = args(
      post("/feedback", { body: "  The return list needs a store filter. " }, someone.cookie),
    );
    const result = await feedbackRoute.action(routeArguments);
    await settle();
    expect(result).toEqual({ sent: true, error: null });
    const { app } = createAppContext();
    expect(await ownedBy(app.db, someone.id).select(feedback, { body: feedback.body })).toEqual([
      { body: "The return list needs a store filter." },
    ]);
  });

  it("refuses an empty or very long message, and more than ten a day", async () => {
    const someone = await newUser();
    for (const body of ["   ", "x".repeat(2001)]) {
      const { args: routeArguments } = args(post("/feedback", { body }, someone.cookie));
      expect(await feedbackRoute.action(routeArguments)).toMatchObject({ init: { status: 400 } });
    }
    for (let sent = 0; sent < 10; sent++) {
      const { args: routeArguments, settle } = args(post("/feedback", { body: `note ${sent}` }, someone.cookie));
      expect(await feedbackRoute.action(routeArguments)).toEqual({ sent: true, error: null });
      await settle();
    }
    const { args: routeArguments } = args(post("/feedback", { body: "one more" }, someone.cookie));
    expect(await feedbackRoute.action(routeArguments)).toMatchObject({ init: { status: 429 } });
  });

  it("is deleted with the account's other rows", async () => {
    const someone = await newUser();
    const { app } = createAppContext();
    await ownedBy(app.db, someone.id).insert(feedback, { body: "goes with the account" });
    await app.db.delete(user).where(eq(user.id, someone.id));
    expect(await app.db.select().from(feedback).where(eq(feedback.userId, someone.id))).toEqual([]);
  });
});

describe("privacy and terms", () => {
  const render = (Component: () => React.ReactElement, path: string) => {
    const Stub = createRoutesStub([{ path, Component }]);
    return renderToString(<Stub initialEntries={[path]} />);
  };

  it("the privacy page names every kind of data an account stores", () => {
    const html = render(Privacy, "/privacy");
    for (const words of [
      "password",
      "network address",
      "nicknames",
      "never card numbers",
      "sample client",
      "feedback box",
      "How many days",
      "Cloudflare",
      "Resend",
      "30 days",
    ]) {
      expect(html, words).toContain(words);
    }
  });

  /** The page as a reader sees it: no tags, plain apostrophes, single spaces. */
  const text = (html: string) =>
    html
      .replace(/<[^>]+>/g, "")
      .replaceAll("&#x27;", "'")
      .replace(/\s+/g, " ");

  it("the privacy page says who handles a payment and what we keep about it", () => {
    const page = text(render(Privacy, "/privacy"));
    for (const words of [
      "Nobody else, apart from Stripe if you pay.",
      "Sold through Link, a Stripe company, is the merchant of record",
      "we never see your card number",
      "If you pay",
      "We keep a short record of each founding member",
      "for as long as tax rules require records of sales",
    ]) {
      expect(page, words).toContain(words);
    }
  });

  it("the terms make the promises Zach approved (2026-12-23)", () => {
    const html = render(Terms, "/terms");
    const page = text(html);
    for (const words of [
      "for organizing businesses in the United States",
      "Early access is free until Bowerkeep becomes a paid app. We'll email you at least 30 days before that day.",
      "you can pay $99, once, plus any sales tax, for 12 months",
      "If it hasn't started by December 31, 2027, you can have your money back.",
      "It doesn't renew by itself",
      "founding members keep the $99 price for as long as they renew each year",
      "the merchant of record",
      "LINK.COM* AUTOSHED BOWERKEEP",
      "within 30 days of paying and we refund the full amount",
      "up to 60 days after you pay",
      "we refund the months you didn't get",
      "Deleting your account doesn't refund a payment by itself",
    ]) {
      expect(page, words).toContain(words);
    }
    expect(html).toContain('href="https://support.link.com/questions/sold-through-link-refunds"');
  });
});
