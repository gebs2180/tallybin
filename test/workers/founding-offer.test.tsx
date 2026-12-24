/** The founding-year offer: who sees the card on /dashboard, when, and the count on /admin. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownedBy } from "~/db/owned.server";
import { client, clientPurchase, purchase, user } from "~/db/schema";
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
const load = (cookie: string, url: string) =>
  dashboard.loader(
    routeArgs(
      get("/dashboard", cookie),
      createAppContext(testEnv({ FOUNDING_OFFER_URL: url, CHECKOUT_ENABLED: "false" })).context,
    ),
  );

/** The dashboard as the server sends it to this account. */
async function pageFor(cookie: string, url = URL_SET): Promise<string> {
  const loaderData = await load(cookie, url);
  const Stub = createRoutesStub([{ id: "dashboard", path: "/dashboard", Component: dashboard.default as never }]);
  return renderToString(
    <Stub initialEntries={["/dashboard"]} hydrationData={{ loaderData: { dashboard: loaderData } }} />,
  );
}

const HEADING = "Founding year: $99, once";

describe("who sees the founding offer", () => {
  it("needs an account 7 full days old", async () => {
    const early = await newAccount({ ageMs: 7 * DAY - SECOND });
    expect(await pageFor(early.cookie)).not.toContain("$99");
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

  it("ends at midnight Eastern after January 31", async () => {
    setNow(Date.UTC(2027, 1, 1, 4, 59, 59));
    const someone = await newAccount({ ageMs: 30 * DAY });
    expect(await pageFor(someone.cookie)).toContain(HEADING);
    setNow(Date.UTC(2027, 1, 1, 5, 0, 0));
    expect(await pageFor(someone.cookie)).not.toContain("$99");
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

describe("the founding offer card", () => {
  it("links to exactly the configured address, and to the terms", async () => {
    const someone = await newAccount({ ageMs: 8 * DAY });
    const card = /<section aria-labelledby="founding-heading".*?<\/section>/s.exec(await pageFor(someone.cookie))?.[0];
    expect([...(card ?? "").matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([URL_SET, "/terms"]);
    expect(card).toContain("Pay $99 on Stripe");
    expect(card).toContain("Read the terms");
    expect(card).toContain("Pay with the email you use for Bowerkeep, so we can match your payment.");
    expect(card).toContain("After January 31 a year is $120.");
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
