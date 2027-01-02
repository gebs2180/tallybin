/** The founding year's dates, what an account can do without a year once PAID_FROM has come, and the account page. */
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ownedBy } from "~/db/owned.server";
import { card, client, clientPurchase, feedback as feedbackTable, user } from "~/db/schema";
import { loadConfig, parseConfig } from "~/lib/config.server";
import { easternWords, parseEasternDay, twelveMonthsAfter } from "~/lib/eastern-time";
import { paidStatus, paidYears } from "~/lib/paid-year.server";
import * as account from "~/routes/account";
import * as exportCsv from "~/routes/account.export-csv";
import * as cards from "~/routes/cards";
import * as clientPage from "~/routes/client";
import * as dashboard from "~/routes/dashboard";
import * as feedback from "~/routes/feedback";
import * as purchaseEdit from "~/routes/purchase-edit";
import * as purchaseNew from "~/routes/purchase-new";
import * as toReturn from "~/routes/to-return";

import { createAppContext, get, post, routeArgs, testEnv, thrownBy } from "./helpers";
import {
  addNotice,
  addPayment,
  DAY,
  FROM,
  HOUR,
  newAccount,
  PAID_FROM,
  PAID_IN_JANUARY,
  setNow,
  YEAR_END,
} from "./paid-helpers";

beforeEach(() => void setNow(FROM - 40 * DAY));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withDate = (paidFrom: unknown = PAID_FROM) => createAppContext(testEnv({ PAID_FROM: paidFrom }));
const iso = (date: Date | undefined) => date?.toISOString();
const from = (day: string) => parseEasternDay(day) as Date;
const limited = async (userId: string, at: number, paidFrom: unknown = PAID_FROM) =>
  (await paidStatus(withDate(paidFrom).app, userId, at)).limited;

describe("PAID_FROM", () => {
  const local = {
    APP_ENV: "local",
    APP_URL: "http://localhost:5173",
    EMAIL_FROM: "a@b.test",
    BETTER_AUTH_SECRET: "x".repeat(32),
  };
  const read = (value: unknown) => {
    const { paidFrom, paidFromProblem } = parseConfig({ ...local, PAID_FROM: value });
    return { at: iso(paidFrom), problem: paidFromProblem };
  };

  it("is midnight Eastern, in summer and winter time", () => {
    expect(read("2027-03-15")).toEqual({ at: "2027-03-15T04:00:00.000Z", problem: undefined });
    expect(read("2027-03-14").at).toBe("2027-03-14T05:00:00.000Z");
    expect(read("2027-11-07").at).toBe("2027-11-07T04:00:00.000Z");
    expect(read("2027-11-08").at).toBe("2027-11-08T05:00:00.000Z");
    expect(read("2028-02-29").at).toBe("2028-02-29T05:00:00.000Z");
  });

  it("is off when empty, and off with the reason named when missing or malformed, without stopping the app", () => {
    expect(read("")).toEqual({ at: undefined, problem: undefined });
    expect(read(undefined)).toEqual({ at: undefined, problem: "missing" });
    for (const value of [
      " ",
      "soon",
      "2027-02-29",
      "2027-13-01",
      "2027-3-15",
      "03/15/2027",
      "2027-03-15T00:00",
      " 2027-03-15",
      "0227-03-15",
      "2026-12-31",
      20270315,
      null,
      true,
      {},
    ]) {
      expect(read(value), JSON.stringify(value)).toEqual({ at: undefined, problem: "malformed" });
    }
  });

  it("logs why it was ignored once per isolate, never the value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loadConfig({ ...local, PAID_FROM: "" });
    expect(warn).not.toHaveBeenCalled();
    const env = { ...local, PAID_FROM: "someday-soon" };
    loadConfig(env);
    loadConfig(env);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).toContain("config.paid_from_ignored");
    expect(JSON.stringify(warn.mock.calls)).toContain("malformed");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("someday");
    loadConfig({ ...local });
    expect(JSON.stringify(warn.mock.calls)).toContain("missing");
  });
});

describe("the founding year", () => {
  const paid = (...days: string[]) => days.map((day, i) => ({ id: `pi_${i}`, createdAt: new Date(day) }));
  const years = (paidFrom: string, ...days: string[]) =>
    paidYears(from(paidFrom), paid(...days)).map(({ start, end }) => [iso(start), iso(end)]);

  it("runs 12 calendar months from PAID_FROM when it was paid before", () => {
    expect(years("2027-03-15", "2027-01-20T15:00:00Z")).toEqual([
      ["2027-03-15T04:00:00.000Z", "2028-03-15T04:00:00.000Z"],
    ]);
  });

  it("from February 29 ends on March 1: at least 12 months", () => {
    expect(years("2028-02-29", "2027-01-20T15:00:00Z")).toEqual([
      ["2028-02-29T05:00:00.000Z", "2029-03-01T05:00:00.000Z"],
    ]);
  });

  it("keeps the Eastern time of day when the year ends under the other clock", () => {
    // March 14, 2027 starts in winter time; a year later the clocks have already gone forward (March 12, 2028).
    expect(iso(twelveMonthsAfter(new Date("2027-03-14T05:00:00Z")))).toBe("2028-03-14T04:00:00.000Z");
  });

  it("isn't an hour short when it would end at a time the clocks skip", () => {
    // 2:30 AM on March 12, 2027. On March 12, 2028 the clocks go from 2:00 to 3:00 AM.
    expect(iso(twelveMonthsAfter(new Date("2027-03-12T07:30:00Z")))).toBe("2028-03-12T07:30:00.000Z");
  });

  it("starts when it is recorded for someone who pays after PAID_FROM", () => {
    expect(years("2027-03-15", "2027-04-02T17:30:15.250Z")).toEqual([
      ["2027-04-02T17:30:15.250Z", "2028-04-02T17:30:15.250Z"],
    ]);
  });

  it("follows the year before it when it was renewed early, and starts anew after a gap", () => {
    expect(years("2027-03-15", "2028-02-20T12:00:00Z", "2027-01-20T12:00:00Z")).toEqual([
      ["2027-03-15T04:00:00.000Z", "2028-03-15T04:00:00.000Z"],
      ["2028-03-15T04:00:00.000Z", "2029-03-15T04:00:00.000Z"],
    ]);
    expect(years("2027-03-15", "2027-01-20T12:00:00Z", "2028-06-01T12:00:00Z")[1]?.[0]).toBe(
      "2028-06-01T12:00:00.000Z",
    );
  });

  it("puts dates in words, with the time only when it isn't midnight", () => {
    expect(easternWords(new Date(FROM))).toBe("March 15, 2027");
    expect(easternWords(new Date("2027-04-04T08:00:03Z"))).toBe("April 4, 2027, 4:00 AM Eastern");
  });
});

describe("who is limited", () => {
  it.each([undefined, "paid", "refunded"] as const)("nobody while PAID_FROM is off: %s", async (payment) => {
    const someone = await newAccount(payment);
    await addNotice(someone.id, FROM - 40 * DAY);
    for (const off of ["", null, "2027-02-30"]) {
      expect(await limited(someone.id, YEAR_END + 400 * DAY, off)).toBe(false);
      expect((await paidStatus(withDate(off).app, someone.id)).years).toEqual([]);
    }
  });

  it("an account without a year, from PAID_FROM to the millisecond", async () => {
    const someone = await newAccount();
    await addNotice(someone.id, FROM - 40 * DAY);
    expect(await limited(someone.id, FROM - 1)).toBe(false);
    expect(await limited(someone.id, FROM)).toBe(true);
  });

  it("a founding member only once the year is over, to the millisecond", async () => {
    const someone = await newAccount("paid");
    await addNotice(someone.id, FROM - 40 * DAY);
    await addNotice(someone.id, YEAR_END - 32 * DAY, `renewal:${someone.purchaseId}`);
    for (const at of [FROM - 1, FROM, YEAR_END - 1]) expect(await limited(someone.id, at), String(at)).toBe(false);
    expect(await limited(someone.id, YEAR_END)).toBe(true);
    await addPayment(someone.id, YEAR_END + DAY);
    expect(await limited(someone.id, YEAR_END + 2 * DAY)).toBe(false);
  });

  it.each(["refunded", "charged_back", "pending", "failed", "expired"] as const)(
    "a payment that is %s gives no year",
    async (status) => {
      const someone = await newAccount(status);
      await addNotice(someone.id, FROM - 40 * DAY);
      const now = await paidStatus(withDate().app, someone.id, FROM);
      expect(now).toEqual({ years: [], limited: true });
    },
  );

  it("another product or another account's year doesn't count", async () => {
    await newAccount("paid");
    const someone = await newAccount();
    await addPayment(someone.id, PAID_IN_JANUARY, "paid", "example-product");
    await addNotice(someone.id, FROM - 40 * DAY);
    expect(await limited(someone.id, FROM)).toBe(true);
  });

  it("not before 30 full days after the account's own notice", async () => {
    const late = await newAccount();
    await addNotice(late.id, FROM - 10 * DAY);
    expect(await limited(late.id, FROM + 20 * DAY - 1)).toBe(false);
    expect(await limited(late.id, FROM + 20 * DAY)).toBe(true);
    const never = await newAccount();
    expect(await limited(never.id, FROM + 300 * DAY)).toBe(false);
    const failed = await newAccount();
    await addNotice(failed.id, null);
    expect(await limited(failed.id, FROM + 300 * DAY)).toBe(false);
  });

  it("not before the date its notice named, when PAID_FROM is moved earlier", async () => {
    const someone = await newAccount();
    await addNotice(someone.id, FROM - 45 * DAY, "paid-from", FROM);
    expect(await limited(someone.id, FROM - 1, "2027-03-05")).toBe(false);
    expect(await limited(someone.id, FROM, "2027-03-05")).toBe(true);
  });

  it("not before 30 days after the renewal email, when that one was late or never went out", async () => {
    const someone = await newAccount("paid");
    await addNotice(someone.id, FROM - 40 * DAY);
    expect(await limited(someone.id, YEAR_END + 300 * DAY)).toBe(false);
    await addNotice(someone.id, YEAR_END - 5 * DAY, `renewal:${someone.purchaseId}`);
    expect(await limited(someone.id, YEAR_END + 25 * DAY - 1)).toBe(false);
    expect(await limited(someone.id, YEAR_END + 25 * DAY)).toBe(true);
  });
});

/** An account with one client, one purchase to return and one card. */
async function withLedger(payment?: "paid") {
  const someone = await newAccount(payment);
  const mine = ownedBy(createAppContext().app.db, someone.id);
  const [clientId, purchaseId, cardId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await mine.insert(client, { id: clientId, label: "Maple Street" });
  await mine.insert(card, { id: cardId, label: "Visa 4821" });
  await mine.insert(clientPurchase, {
    id: purchaseId,
    clientId,
    cardId,
    item: "Bins",
    costCents: 500,
    boughtOn: "2027-01-10",
    status: "to_return",
  });
  const rows = async () => [
    await mine.select(client, { id: client.id, label: client.label, archivedAt: client.archivedAt }),
    await mine.select(card, { id: card.id, label: card.label }),
    await mine.select(clientPurchase, {
      id: clientPurchase.id,
      item: clientPurchase.item,
      status: clientPurchase.status,
      invoicedOn: clientPurchase.invoicedOn,
    }),
  ];
  return { ...someone, clientId, purchaseId, cardId, rows };
}
type Ledger = Awaited<ReturnType<typeof withLedger>>;
type Call = [action: (args: never) => unknown, fields: (who: Ledger) => Record<string, string>];

const fields = { item: "Jars", store: "", cost: "12.00", card: "", boughtOn: "2027-03-01", status: "kept" };
/** Every form that writes the ledger. The scan below fails when a route that writes it isn't here. */
const WRITES: Record<string, Call[]> = {
  "dashboard.tsx": [
    [dashboard.action, () => ({ intent: "add-client", label: "Oak Lane", project: "" })],
    [dashboard.action, () => ({ intent: "clear-sample" })],
  ],
  "client.tsx": [
    [clientPage.action, (who) => ({ intent: "status", purchaseId: who.purchaseId, status: "kept" })],
    [clientPage.action, (who) => ({ intent: "invoice", purchaseId: who.purchaseId })],
    [clientPage.action, (who) => ({ intent: "uninvoice", purchaseId: who.purchaseId })],
    [clientPage.action, () => ({ intent: "edit-client", label: "Changed", project: "" })],
    [clientPage.action, () => ({ intent: "archive" })],
    [clientPage.action, () => ({ intent: "unarchive" })],
    [clientPage.action, () => ({ intent: "delete-client", confirm: "yes" })],
  ],
  "purchase-new.tsx": [
    [purchaseNew.action, () => fields],
    [purchaseNew.action, () => ({ ...fields, intent: "save-another" })],
  ],
  "purchase-edit.tsx": [
    [purchaseEdit.action, () => fields],
    [purchaseEdit.action, () => ({ intent: "delete" })],
  ],
  "cards.tsx": [
    [cards.action, (who) => ({ intent: "rename", cardId: who.cardId, label: "Changed" })],
    [cards.action, (who) => ({ intent: "delete", cardId: who.cardId })],
  ],
  "to-return.tsx": [[toReturn.action, (who) => ({ intent: "returned", purchaseId: who.purchaseId })]],
};
const ALL_WRITES = Object.entries(WRITES).flatMap(([file, calls]) =>
  calls.map(([action, body]) => ({ file, action, body, name: `${file} ${body({} as Ledger).intent ?? "save"}` })),
);

function submit(call: (typeof ALL_WRITES)[number], who: Ledger, paidFrom: unknown) {
  const params = { clientId: who.clientId, purchaseId: who.purchaseId };
  return call.action({
    ...routeArgs(post("/x", call.body(who), who.cookie), withDate(paidFrom).context),
    params,
  } as never);
}
const answer = async (run: () => unknown) => {
  try {
    return await run();
  } catch (thrown) {
    return thrown;
  }
};

describe("writing the ledger", () => {
  it.each(ALL_WRITES)("$name is refused for a limited account, with the reason, and changes nothing", async (call) => {
    const someone = await withLedger();
    await addNotice(someone.id, FROM - 40 * DAY);
    const before = await someone.rows();
    setNow(FROM);
    const refusal = (await thrownBy(() => submit(call, someone, PAID_FROM))) as Response;
    expect(refusal.status).toBe(303);
    expect(refusal.headers.get("Location")).toBe("/account");
    expect(await someone.rows()).toEqual(before);
  });

  it.each(ALL_WRITES)("$name goes on as before without a date, and with a year", async (call) => {
    for (const [payment, paidFrom] of [
      [undefined, ""],
      ["paid", PAID_FROM],
    ] as const) {
      const someone = await withLedger(payment);
      await addNotice(someone.id, FROM - 40 * DAY);
      setNow(FROM + HOUR);
      const result = await answer(() => submit(call, someone, paidFrom));
      if (result instanceof Response) expect(result.headers.get("Location")).not.toBe("/account");
      else expect(result).not.toHaveProperty("init");
    }
  });

  it("is checked in every route that writes it", () => {
    const sources = import.meta.glob<string>("../../app/routes/*.tsx", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const writes =
      /\bmine\s*\.(insert|update|delete)\(\s*(?!feedback)|\b(addPurchase|updatePurchase|setPurchaseStatus|markInvoiced|unmarkInvoiced|clearSampleData)\(/;
    const writing = Object.entries(sources).filter(([, source]) => writes.test(source));
    expect(writing.map(([path]) => path.split("/").at(-1)).sort()).toEqual(Object.keys(WRITES).sort());
    for (const [path, source] of writing) expect(source, path).toContain("requireLedgerWrites(");
  });

  it("is asked before the form for a new purchase is filled in, and not while there is no date", async () => {
    const someone = await withLedger();
    await addNotice(someone.id, FROM - 40 * DAY);
    setNow(FROM);
    const open = (paidFrom: unknown) =>
      purchaseNew.loader({
        ...routeArgs(get("/x", someone.cookie), withDate(paidFrom).context),
        params: { clientId: someone.clientId },
      });
    expect(((await thrownBy(() => open(PAID_FROM))) as Response).headers.get("Location")).toBe("/account");
    expect(await open("")).toHaveProperty("client");
  });

  it("isn't needed to read, download, send feedback or delete the account", async () => {
    const someone = await withLedger();
    await addNotice(someone.id, FROM - 40 * DAY);
    setNow(FROM);
    const { context, app } = withDate();
    const args = (path: string, params = {}) => ({ ...routeArgs(get(path, someone.cookie), context), params }) as never;
    expect((await dashboard.loader(args("/dashboard"))).clients).toHaveLength(1);
    expect((await clientPage.loader(args("/x", { clientId: someone.clientId }))).purchases).toHaveLength(1);
    expect((await toReturn.loader(args("/to-return"))).rows).toHaveLength(1);
    const csv = await exportCsv.loader(args("/account/export.csv"));
    expect(await csv.text()).toContain("Maple Street");
    await feedback.action(routeArgs(post("/feedback", { body: "Too dear" }, someone.cookie), context));
    expect(
      await app.db.select({ id: feedbackTable.id }).from(feedbackTable).where(eq(feedbackTable.userId, someone.id)),
    ).toHaveLength(1);
    await app.db.delete(user).where(eq(user.id, someone.id));
  });
});

describe("the account page", () => {
  async function pageFor(cookie: string, paidFrom: unknown) {
    const { context } = createAppContext(testEnv({ PAID_FROM: paidFrom, SUPPORT_EMAIL: "help@example.test" }));
    const loaderData = await account.loader(routeArgs(get("/account", cookie), context));
    const Stub = createRoutesStub([{ id: "account", path: "/account", Component: account.default as never }]);
    return renderToString(
      <Stub initialEntries={["/account"]} hydrationData={{ loaderData: { account: loaderData } }} />,
    ).replaceAll("<!-- -->", "");
  }

  it.each([undefined, "paid", "refunded"] as const)("says nothing of a year without a date: %s", async (payment) => {
    const someone = await newAccount(payment);
    await addNotice(someone.id, FROM - 40 * DAY);
    setNow(FROM + HOUR);
    const page = await pageFor(someone.cookie, "");
    expect(page).toContain("Export your data");
    expect(page.toLowerCase()).not.toContain("founding");
    expect(page).not.toContain("paid app");
  });

  it("shows a founding member the start and end, before and during the year", async () => {
    const someone = await newAccount("paid");
    for (const at of [FROM - 20 * DAY, FROM + 20 * DAY]) {
      setNow(at);
      const page = await pageFor(someone.cookie, PAID_FROM);
      expect(page).toContain("Your founding year");
      expect(page).toContain("March 15, 2027 to March 15, 2028");
      expect(page).not.toContain("can’t add");
    }
  });

  it("shows nobody else a year", async () => {
    for (const payment of [undefined, "refunded", "charged_back"] as const) {
      expect(await pageFor((await newAccount(payment)).cookie, PAID_FROM)).not.toContain("Your founding year");
    }
  });

  it("tells a limited account why, what still works and how to go on", async () => {
    const someone = await newAccount();
    await addNotice(someone.id, FROM - 40 * DAY);
    setNow(FROM - 1);
    expect(await pageFor(someone.cookie, PAID_FROM)).not.toContain("can’t add");
    setNow(FROM);
    const page = await pageFor(someone.cookie, PAID_FROM);
    expect(page).toContain("You can’t add or change anything right now");
    expect(page).toContain("your account has no paid year");
    expect(page).toContain("help@example.test");
  });
});
