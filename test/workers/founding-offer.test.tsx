/** The founding-year offer: who sees the card on /dashboard, when, and the count on /admin. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownedBy } from "~/db/owned.server";
import { client, clientPurchase, foundingOffer, purchase, session, user } from "~/db/schema";
import { findProduct, FOUNDING_YEAR, productName } from "~/lib/products";
import { usageCounts } from "~/lib/usage.server";
import * as dashboard from "~/routes/dashboard";

import { createAppContext, createSignedInUser, get, post, routeArgs, testEnv } from "./helpers";

const URL_SET = "https://buy.stripe.com/test_abc";
const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const NOW = Date.UTC(2027, 0, 15, 12);

// Only the clock is fake: the account, its session and the page all see the same time.
const setNow = (at: number) => vi.useFakeTimers({ now: at, toFake: ["Date"] });

beforeEach(() => void setNow(NOW));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let count = 0;

async function newAccount(options: { ageMs: number; purchases?: ("real" | "sample")[] }) {
  const someone = await createSignedInUser(`founding-${++count}-${crypto.randomUUID()}@example.test`);
  const { app } = createAppContext();
  await app.db
    .update(user)
    .set({ createdAt: new Date(Date.now() - options.ageMs) })
    .where(eq(user.id, someone.id));
  // Tests move the clock by weeks: stay signed in.
  await app.db
    .update(session)
    .set({ expiresAt: new Date(Date.now() + 1000 * DAY) })
    .where(eq(session.userId, someone.id));
  const mine = ownedBy(app.db, someone.id);
  for (const kind of options.purchases ?? ["real"]) {
    const clientId = crypto.randomUUID();
    const sample = kind === "sample";
    await mine.insert(client, { id: clientId, label: "Maple Street", sample });
    await mine.insert(clientPurchase, { clientId, item: "Bins", costCents: 500, boughtOn: "2027-01-10", sample });
  }
  return someone;
}

const addFoundingRow = (userId: string, status: "pending" | "paid" | "refunded" | "charged_back" | "expired") =>
  createAppContext()
    .app.db.insert(purchase)
    .values({
      id: `pi_test${crypto.randomUUID().replaceAll("-", "")}`,
      userId,
      productId: "founding-year-2027",
      amountTotal: 9900,
      currency: "usd",
      status,
    });

/** Checkout is off, as it ships: with it on, the dashboard also lists purchases with their prices. */
function load(cookie: string, url: string, { closing = false, headers = {} }: LoadOptions = {}) {
  const request = get("/dashboard", cookie);
  for (const [name, value] of Object.entries(headers)) request.headers.set(name, value);
  const vars = { FOUNDING_OFFER_URL: url, FOUNDING_OFFER_CLOSING: String(closing), CHECKOUT_ENABLED: "false" };
  return dashboard.loader(routeArgs(request, createAppContext(testEnv(vars)).context));
}
interface LoadOptions {
  /** FOUNDING_OFFER_CLOSING */
  closing?: boolean;
  headers?: Record<string, string>;
}

/** The dashboard as the server sends it to this account. */
async function pageFor(cookie: string, url = URL_SET, options?: LoadOptions): Promise<string> {
  const loaderData = await load(cookie, url, options);
  const Stub = createRoutesStub([{ id: "dashboard", path: "/dashboard", Component: dashboard.default as never }]);
  return renderToString(
    <Stub initialEntries={["/dashboard"]} hydrationData={{ loaderData: { dashboard: loaderData } }} />,
  ).replaceAll("<!-- -->", ""); // React's marks between two pieces of text
}

const HEADING = "Founding year: $99, once";

describe("who sees the founding offer", () => {
  it("needs an account 7 full days old", async () => {
    const early = await newAccount({ ageMs: 7 * DAY - SECOND });
    expect(await pageFor(early.cookie)).not.toContain("$99");
    setNow(NOW + SECOND - 1);
    expect(await pageFor(early.cookie)).not.toContain("$99");
    setNow(NOW + SECOND);
    expect(await pageFor(early.cookie)).toContain(HEADING);
    setNow(NOW);
    const ready = await newAccount({ ageMs: 7 * DAY });
    expect(await pageFor(ready.cookie)).toContain(HEADING);
  });

  it("needs a real purchase, not sample ones", async () => {
    const onlySample = await newAccount({ ageMs: 8 * DAY, purchases: ["sample", "sample"] });
    expect(await pageFor(onlySample.cookie)).not.toContain("$99");
    const both = await newAccount({ ageMs: 8 * DAY, purchases: ["sample", "real"] });
    expect(await pageFor(both.cookie)).toContain(HEADING);
  });

  it("never comes from another account's purchase", async () => {
    const buyer = await newAccount({ ageMs: 8 * DAY });
    const other = await newAccount({ ageMs: 8 * DAY, purchases: [] });
    expect(await pageFor(buyer.cookie)).toContain(HEADING);
    expect(await pageFor(other.cookie)).not.toContain("$99");
  });

  it.each(["pending", "paid", "refunded", "charged_back", "expired"] as const)(
    "goes away with a founding-year row that is %s",
    async (status) => {
      const someone = await newAccount({ ageMs: 8 * DAY });
      expect(await pageFor(someone.cookie)).toContain(HEADING);
      await addFoundingRow(someone.id, status);
      expect(await pageFor(someone.cookie)).not.toContain("$99");
    },
  );

  it("stays for an account that bought something else, or when someone else is a member", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const { app } = createAppContext();
    await app.db.insert(purchase).values({
      id: `cs_test_${crypto.randomUUID()}`,
      userId: someone.id,
      productId: "example-product",
      amountTotal: 500,
      currency: "usd",
      status: "paid",
    });
    await addFoundingRow((await newAccount({ ageMs: 8 * DAY })).id, "paid");
    expect(await pageFor(someone.cookie)).toContain(HEADING);
  });
});

/** When the offer first appeared to this account, or undefined when it hasn't. */
const firstShown = async (userId: string) =>
  (
    await createAppContext()
      .app.db.select({ at: foundingOffer.firstShownAt })
      .from(foundingOffer)
      .where(eq(foundingOffer.userId, userId))
  ).map((row) => row.at.getTime());

describe("each account's 14 days", () => {
  const END = "January 29, 2027, 7:00 AM Eastern";

  it("start when the card first appears and end exactly 14 days later", async () => {
    const someone = await newAccount({ ageMs: 30 * DAY });
    expect(await pageFor(someone.cookie)).toContain(HEADING);
    expect(await firstShown(someone.id)).toEqual([NOW]);
    setNow(NOW + 14 * DAY - 1);
    const last = await pageFor(someone.cookie);
    expect(last).toContain(HEADING);
    expect(last).toContain(END);
    setNow(NOW + 14 * DAY);
    expect(await pageFor(someone.cookie)).not.toContain("$99");
    setNow(NOW + 400 * DAY);
    expect(await pageFor(someone.cookie)).not.toContain("$99");
    expect(await firstShown(someone.id)).toEqual([NOW]);
  });

  it("give each account its own date, past January 31 and across the clock change", async () => {
    const first = await newAccount({ ageMs: 8 * DAY });
    expect(await pageFor(first.cookie)).toContain(`open to you until ${END}.`);
    setNow(Date.UTC(2027, 2, 2, 20, 15, 59));
    const second = await newAccount({ ageMs: 8 * DAY });
    // 3:15 PM in winter time is 4:15 PM once the clocks have gone forward on March 14.
    expect(await pageFor(second.cookie)).toContain("open to you until March 16, 2027, 4:15 PM Eastern.");
    expect(await pageFor(first.cookie)).not.toContain("$99");
  });

  it("don't run while the account can't see the card", async () => {
    // The offer is off, then there is no real purchase, then the account is too young.
    const off = await newAccount({ ageMs: 60 * DAY });
    expect(await pageFor(off.cookie, "")).not.toContain("$99");
    const nothingLogged = await newAccount({ ageMs: 60 * DAY, purchases: ["sample"] });
    expect(await pageFor(nothingLogged.cookie)).not.toContain("$99");
    const young = await newAccount({ ageMs: 6 * DAY });
    expect(await pageFor(young.cookie)).not.toContain("$99");
    for (const { id } of [off, nothingLogged, young]) expect(await firstShown(id)).toEqual([]);

    setNow(NOW + 20 * DAY);
    const clientId = crypto.randomUUID();
    const mine = ownedBy(createAppContext().app.db, nothingLogged.id);
    await mine.insert(client, { id: clientId, label: "Oak Lane" });
    await mine.insert(clientPurchase, { clientId, item: "Bins", costCents: 500, boughtOn: "2027-02-04" });
    for (const { id, cookie } of [off, nothingLogged, young]) {
      expect(await pageFor(cookie)).toContain("open to you until February 18, 2027, 7:00 AM Eastern.");
      expect(await firstShown(id)).toEqual([NOW + 20 * DAY]);
    }
  });

  it("don't restart when purchases are deleted and logged again", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    await pageFor(someone.cookie);
    const mine = ownedBy(createAppContext().app.db, someone.id);
    setNow(NOW + 5 * DAY);
    await mine.delete(client);
    await mine.delete(clientPurchase);
    expect(await pageFor(someone.cookie)).not.toContain("$99");
    const clientId = crypto.randomUUID();
    await mine.insert(client, { id: clientId, label: "Oak Lane" });
    await mine.insert(clientPurchase, { clientId, item: "Bins", costCents: 500, boughtOn: "2027-01-20" });
    expect(await pageFor(someone.cookie)).toContain(END);
    setNow(NOW + 14 * DAY);
    expect(await pageFor(someone.cookie)).not.toContain("$99");
  });

  it("don't restart when the offer is turned off and on, or the link changes", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    await pageFor(someone.cookie);
    setNow(NOW + 10 * DAY);
    expect(await pageFor(someone.cookie, "")).not.toContain("$99");
    expect(await pageFor(someone.cookie, "https://buy.stripe.com/test_other")).toContain(END);
    setNow(NOW + 14 * DAY);
    expect(await pageFor(someone.cookie, "https://buy.stripe.com/test_other")).not.toContain("$99");
  });

  it("start once when several tabs open together", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const pages = await Promise.all(Array.from({ length: 5 }, () => pageFor(someone.cookie)));
    for (const page of pages) expect(page).toContain(END);
    expect(await firstShown(someone.id)).toEqual([NOW]);
  });

  it.each([{ "Sec-Purpose": "prefetch;prerender" }, { "Sec-Purpose": "prefetch" }, { Purpose: "prefetch" }] as Record<
    string,
    string
  >[])("don't start when a browser loads the page ahead of time: %o", async (headers) => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    expect(await pageFor(someone.cookie, URL_SET, { headers })).not.toContain("$99");
    expect(await firstShown(someone.id)).toEqual([]);
    setNow(NOW + 10 * DAY);
    expect(await pageFor(someone.cookie)).toContain("open to you until February 8, 2027, 7:00 AM Eastern.");
    // Days already running show on a page loaded ahead too: the person may well open it.
    expect(await pageFor(someone.cookie, URL_SET, { headers })).toContain(HEADING);
  });

  it("run to their end while the offer is closing, and start for nobody else", async () => {
    const shown = await newAccount({ ageMs: 8 * DAY });
    const notShown = await newAccount({ ageMs: 8 * DAY });
    await pageFor(shown.cookie);
    setNow(NOW + 14 * DAY - 1);
    expect(await pageFor(shown.cookie, URL_SET, { closing: true })).toContain(END);
    expect(await pageFor(notShown.cookie, URL_SET, { closing: true })).not.toContain("$99");
    expect(await firstShown(notShown.id)).toEqual([]);
    setNow(NOW + 14 * DAY);
    expect(await pageFor(shown.cookie, URL_SET, { closing: true })).not.toContain("$99");
  });

  it("don't start when the first showing can't be stored, and the client list still loads", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const { DB } = createAppContext().app.env;
    await DB.exec(
      "CREATE TRIGGER refuse_offer BEFORE INSERT ON founding_offer BEGIN SELECT RAISE(ABORT, 'refused'); END",
    );
    try {
      const page = await pageFor(someone.cookie);
      expect(page).toContain("Maple Street");
      expect(page).not.toContain("$99");
    } finally {
      await DB.exec("DROP TRIGGER refuse_offer");
    }
    setNow(NOW + 3 * DAY);
    expect(await pageFor(someone.cookie)).toContain("open to you until February 1, 2027, 7:00 AM Eastern.");
  });

  it("don't start for an account that already has a founding year", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    await addFoundingRow(someone.id, "paid");
    await pageFor(someone.cookie);
    expect(await firstShown(someone.id)).toEqual([]);
  });
});

describe("the founding offer card", () => {
  it("links to exactly the configured address, and to the terms", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const card = /<section aria-labelledby="founding-heading".*?<\/section>/s.exec(await pageFor(someone.cookie))?.[0];
    expect([...(card ?? "").matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([URL_SET, "/terms"]);
    expect(card).toContain("Pay $99 on Stripe");
    expect(card).toContain("Read the terms");
    expect(card).toContain("Pay with the email you use for Bowerkeep, so we can match your payment.");
    expect(card).toContain("After that date a year is $120.");
  });

  it("is absent, and the page otherwise identical, while no address is set", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const off = await pageFor(someone.cookie, "");
    expect(off).not.toContain("$99");
    expect(off.toLowerCase()).not.toContain("founding");
    const on = await pageFor(someone.cookie);
    expect(on).toContain(HEADING);
    expect(on.replace(/<section aria-labelledby="founding-heading".*?<\/section>/s, "")).toBe(off);
  });
});

describe("the founding-year count on /admin", () => {
  it("counts accounts that qualify, without the ones that already have a founding year", async () => {
    const { app } = createAppContext();
    const before = (await usageCounts(app.db)).qualifyForFoundingYear;
    const over = Date.UTC(2027, 1, 1, 5);
    const beforeAtEnd = (await usageCounts(app.db, over)).qualifyForFoundingYear;
    const three = [
      await newAccount({ ageMs: 7 * DAY, purchases: ["real", "real"] }),
      await newAccount({ ageMs: 8 * DAY }),
      await newAccount({ ageMs: 40 * DAY }),
    ];
    await newAccount({ ageMs: 7 * DAY - SECOND });
    await newAccount({ ageMs: 8 * DAY, purchases: ["sample"] });
    expect((await usageCounts(app.db)).qualifyForFoundingYear - before).toBe(3);
    await addFoundingRow(three[0]?.id ?? "", "refunded");
    expect((await usageCounts(app.db)).qualifyForFoundingYear - before).toBe(2);
    // Still counted once the offer is over: the same two, and the account that has turned seven days old since.
    expect((await usageCounts(app.db, over)).qualifyForFoundingYear - beforeAtEnd).toBe(3);
  });
});

describe("the open offers on /admin", () => {
  it("counts accounts whose 14 days are running, without the ones that have paid", async () => {
    const { app } = createAppContext();
    const open = async (at = Date.now()) => (await usageCounts(app.db, at)).openFoundingOffers;
    const end = NOW + 14 * DAY;
    const before = { now: await open(), last: await open(end - 1), over: await open(end) };
    const waiting = await newAccount({ ageMs: 8 * DAY });
    const payer = await newAccount({ ageMs: 8 * DAY });
    await newAccount({ ageMs: 8 * DAY }); // qualifies, but hasn't opened the page
    await pageFor(waiting.cookie);
    await pageFor(payer.cookie);
    expect((await open()) - before.now).toBe(2);
    await addFoundingRow(payer.id, "paid");
    expect((await open()) - before.now).toBe(1);
    expect((await open(end - 1)) - before.last).toBe(1);
    expect((await open(end)) - before.over).toBe(0);
  });
});

describe("the founding year in the app's own checkout", () => {
  it("is refused, and no Stripe session is created", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const fetched = vi.spyOn(globalThis, "fetch");
    const { context } = createAppContext();
    const result = await dashboard.action(
      routeArgs(post("/dashboard", { intent: "checkout", productId: "founding-year-2027" }, someone.cookie), context),
    );
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(fetched).not.toHaveBeenCalled();
    expect(findProduct("founding-year-2027")).toBeUndefined();
    expect(productName("founding-year-2027")).toBe("Bowerkeep founding year");
    expect(FOUNDING_YEAR).toMatchObject({ id: "founding-year-2027", unitAmount: 9900, currency: "usd" });
  });
});
