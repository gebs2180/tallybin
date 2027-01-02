/** What a founding member sees on /dashboard, and what the account page says deletion leaves behind. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { ownedBy } from "~/db/owned.server";
import { client, clientPurchase, foundingOffer, purchase, user } from "~/db/schema";
import * as account from "~/routes/account";
import * as dashboard from "~/routes/dashboard";

import { createAppContext, createSignedInUser, get, routeArgs, testEnv } from "./helpers";

const MEMBER = "You’re a founding member";
const URL_SET = "https://buy.stripe.com/test_abc";
const { app } = createAppContext();

/** An account the offer is for: eight days old, with a real purchase. */
async function newAccount() {
  const someone = await createSignedInUser(`member-${crypto.randomUUID()}@example.test`);
  await app.db
    .update(user)
    .set({ createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) })
    .where(eq(user.id, someone.id));
  const mine = ownedBy(app.db, someone.id);
  const clientId = crypto.randomUUID();
  await mine.insert(client, { id: clientId, label: "Maple Street" });
  await mine.insert(clientPurchase, { clientId, item: "Bins", costCents: 500, boughtOn: "2027-01-10" });
  return someone;
}

const addRow = (
  userId: string,
  status: "pending" | "paid" | "refunded" | "charged_back" | "expired",
  productId = "founding-year-2027",
) => app.db.insert(purchase).values({ id: `row_${crypto.randomUUID()}`, userId, productId, status });

async function pageFor(cookie: string, url = URL_SET): Promise<string> {
  const { context } = createAppContext(testEnv({ FOUNDING_OFFER_URL: url, CHECKOUT_ENABLED: "false" }));
  const loaderData = await dashboard.loader(routeArgs(get("/dashboard", cookie), context));
  const Stub = createRoutesStub([{ id: "dashboard", path: "/dashboard", Component: dashboard.default as never }]);
  return renderToString(
    <Stub initialEntries={["/dashboard"]} hydrationData={{ loaderData: { dashboard: loaderData } }} />,
  );
}

it("confirms a paid founding year, with the offer switched on or off", async () => {
  const someone = await newAccount();
  expect(await pageFor(someone.cookie)).not.toContain(MEMBER);
  await addRow(someone.id, "paid");
  for (const url of [URL_SET, ""]) {
    const page = await pageFor(someone.cookie, url);
    expect(page).toContain(MEMBER);
    expect(page).not.toContain("$99");
  }
});

it("still confirms once the account's 14 days for the offer are over", async () => {
  const someone = await newAccount();
  const firstShownAt = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  await ownedBy(app.db, someone.id).insert(foundingOffer, { firstShownAt });
  expect(await pageFor(someone.cookie)).not.toContain("$99");
  await addRow(someone.id, "paid");
  expect(await pageFor(someone.cookie)).toContain(MEMBER);
});

it.each(["pending", "refunded", "charged_back", "expired"] as const)(
  "shows neither the confirmation nor the offer when the founding year is %s",
  async (status) => {
    const someone = await newAccount();
    await addRow(someone.id, status);
    const page = await pageFor(someone.cookie);
    expect(page).not.toContain(MEMBER);
    expect(page).not.toContain("$99");
  },
);

it("still confirms when one of two payments was refunded", async () => {
  const someone = await newAccount();
  await addRow(someone.id, "refunded");
  await addRow(someone.id, "paid");
  expect(await pageFor(someone.cookie)).toContain(MEMBER);
});

it("never confirms from another account's payment or another product", async () => {
  const someone = await newAccount();
  await addRow((await newAccount()).id, "paid");
  await addRow(someone.id, "paid", "example-product");
  expect(await pageFor(someone.cookie)).not.toContain(MEMBER);
});

it("says on the account page that deleting keeps the payment records and doesn't refund", async () => {
  const someone = await newAccount();
  const loaderData = await account.loader(routeArgs(get("/account", someone.cookie), createAppContext().context));
  const Stub = createRoutesStub([{ id: "account", path: "/account", Component: account.default as never }]);
  const page = renderToString(
    <Stub initialEntries={["/account"]} hydrationData={{ loaderData: { account: loaderData } }} />,
  );
  expect(page).not.toContain("no longer names you");
  expect(page).toContain("refund you or remove the payment");
  expect(page).toContain("which includes your email address");
  expect(page).toMatch(/href="\/privacy"/);
});
