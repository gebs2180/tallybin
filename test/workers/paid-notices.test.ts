/** The two emails about paying: who gets them, when, what they say, and that none goes out twice. */
import { eq } from "drizzle-orm";
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { billingNotice, opsFailure, purchase, user } from "~/db/schema";
import { getAlertContext } from "~/lib/mailer.server";
import { EmailSendError, type EmailMessage } from "~/lib/email.server";
import type { MailMessage, MailResult } from "~/lib/mail-binding";
import { sendPaidNotices, SENDS_PER_RUN } from "~/lib/paid-notices.server";
import { paidStatus } from "~/lib/paid-year.server";

import { scheduled } from "../../workers/scheduled";
import { createAppContext, testEnv } from "./helpers";
import {
  addNotice,
  addPayment,
  DAY,
  FROM,
  HOUR,
  newAccount,
  noticesOf,
  PAID_FROM,
  setNow,
  YEAR_END,
} from "./paid-helpers";

const db = createAppContext().app.db;
const OPEN = FROM - 45 * DAY;

beforeEach(async () => {
  setNow(OPEN);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  await db.delete(opsFailure);
  await db.delete(purchase);
  await db.delete(user);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Fail = (message: EmailMessage, attempt: number) => unknown;

/** One daily run, with a mailer that records what went out. `fail` returns what to throw instead. */
async function run(options: { paidFrom?: unknown; fail?: Fail; supportEmail?: string } = {}) {
  const { paidFrom = PAID_FROM, supportEmail = "help@example.test" } = options;
  const { app } = createAppContext(testEnv({ PAID_FROM: paidFrom, SUPPORT_EMAIL: supportEmail }));
  const sent: EmailMessage[] = [];
  const tried: EmailMessage[] = [];
  const mailer = {
    send(message: EmailMessage) {
      tried.push(message);
      const error = options.fail?.(message, tried.length);
      if (error) return Promise.reject(error as Error);
      sent.push(message);
      return Promise.resolve();
    },
  };
  await sendPaidNotices({ db: app.db, config: app.config, mailer, alerts: getAlertContext(app) });
  return { sent, tried, to: sent.map((message) => message.to) };
}
const refusedBy = (code: string, status = 422) => new EmailSendError("refused", status, code);
const failures = () => db.select({ source: opsFailure.source, key: opsFailure.key }).from(opsFailure);

describe("without a date", () => {
  it.each(["", "2027-02-30"])("nobody gets an email: %o", async (paidFrom) => {
    for (const payment of [undefined, "paid", "refunded"] as const) await newAccount(payment);
    for (const at of [OPEN, FROM, YEAR_END - 10 * DAY, YEAR_END + DAY]) {
      setNow(at);
      expect((await run({ paidFrom })).tried).toEqual([]);
    }
    expect(await db.select().from(billingNotice)).toEqual([]);
  });

  it("a malformed one is reported to the owner by the daily run, an empty one isn't", async () => {
    await run({ paidFrom: "" });
    expect(await failures()).toEqual([]);
    await run({ paidFrom: "15 March" });
    expect(await failures()).toEqual([{ source: "billing_notice", key: "PAID_FROM malformed" }]);
  });
});

describe("the notice that it becomes a paid app", () => {
  it("goes to every account once, from 45 days before", async () => {
    const [free, member] = [await newAccount(), await newAccount("paid")];
    setNow(OPEN - 1);
    expect((await run()).to).toEqual([]);
    setNow(OPEN);
    expect((await run()).to.sort()).toEqual([free.email, member.email].sort());
    expect((await run()).to).toEqual([]);
    setNow(FROM + 100 * DAY);
    expect((await run()).to).toEqual([]);
    expect((await noticesOf(free.id))[0]).toMatchObject({ kind: "paid-from", sentAt: new Date(OPEN) });
  });

  it("names the price, the last free day and what still works for an account without a year", async () => {
    await newAccount();
    const [email] = (await run()).sent;
    expect(email?.subject).toBe("Bowerkeep becomes a paid app on March 15, 2027");
    expect(email?.text).toContain("free for you until March 15, 2027");
    expect(email?.text).toContain("$120");
    expect(email?.text).toContain("download");
    expect(email?.text).toContain("http://localhost:5173/account");
    expect(email?.text).toContain("Reply to this email");
    expect(email?.html).toContain("$120");
  });

  it("gives a late account its own 30 days, and says so", async () => {
    setNow(FROM - 10 * DAY + 4 * HOUR);
    const someone = await newAccount();
    const [email] = (await run()).sent;
    expect(email?.text).toContain("free for you until April 4, 2027, 4:00 AM Eastern");
    const limited = async (at: number) =>
      (await paidStatus(createAppContext(testEnv({ PAID_FROM })).app, someone.id, at)).limited;
    expect(await limited(FROM + 20 * DAY + 4 * HOUR - 1)).toBe(false);
    expect(await limited(FROM + 20 * DAY + 4 * HOUR)).toBe(true);
  });

  it("reaches an account made after the date, in the past tense", async () => {
    setNow(FROM + 50 * DAY);
    await newAccount(undefined, FROM + 50 * DAY);
    expect((await run()).sent[0]?.subject).toBe("Bowerkeep became a paid app on March 15, 2027");
  });

  it("tells a founding member their dates and that there is nothing to pay", async () => {
    await newAccount("paid");
    const [email] = (await run()).sent;
    expect(email?.text).toContain("March 15, 2027 to March 15, 2028");
    expect(email?.text).toContain("nothing to pay");
    expect(email?.text).not.toContain("$120");
  });

  it("treats a refunded member as an account without a year", async () => {
    await newAccount("refunded");
    expect((await run()).sent[0]?.text).toContain("$120");
  });

  it("tells a member whose payment is refunded later afresh, and limits them only 30 days after that", async () => {
    const someone = await newAccount("paid");
    const limited = async (at: number) =>
      (await paidStatus(createAppContext(testEnv({ PAID_FROM })).app, someone.id, at)).limited;
    expect((await run()).sent[0]?.text).toContain("nothing to pay");
    await db.update(purchase).set({ status: "refunded" }).where(eq(purchase.id, someone.purchaseId));
    expect(await limited(FROM + 300 * DAY)).toBe(false);
    setNow(FROM + 10 * DAY);
    expect((await run()).sent[0]?.text).toContain("$120");
    expect((await run()).to).toEqual([]);
    expect(await limited(FROM + 40 * DAY - 1)).toBe(false);
    expect(await limited(FROM + 40 * DAY)).toBe(true);
  });

  it("says nothing more to someone who pays after their notice", async () => {
    const someone = await newAccount();
    expect((await run()).to).toHaveLength(1);
    await addPayment(someone.id, OPEN + DAY);
    setNow(OPEN + 2 * DAY);
    expect((await run()).to).toEqual([]);
  });

  it("waits for a confirmed address, and doesn't offer a reply nobody reads", async () => {
    const someone = await newAccount();
    await db.update(user).set({ emailVerified: false }).where(eq(user.id, someone.id));
    expect((await run()).to).toEqual([]);
    await db.update(user).set({ emailVerified: true }).where(eq(user.id, someone.id));
    const [email] = (await run({ supportEmail: "" })).sent;
    expect(email?.to).toBe(someone.email);
    expect(email?.text).not.toContain("Reply");
  });
});

describe("the renewal email", () => {
  const due = YEAR_END - 32 * DAY;
  async function member(payment: "paid" | "refunded" | "charged_back" = "paid") {
    const someone = await newAccount(payment);
    await addNotice(someone.id, OPEN);
    return someone;
  }

  it("goes out once, a month before the year ends, with the $99 price", async () => {
    const someone = await member();
    await addNotice((await newAccount()).id, OPEN);
    setNow(due - 1);
    expect((await run()).to).toEqual([]);
    setNow(due);
    const { sent } = await run();
    expect(sent.map((message) => message.to)).toEqual([someone.email]);
    expect(sent[0]?.subject).toBe("Your Bowerkeep year ends on March 15, 2028");
    expect(sent[0]?.text).toContain("$99");
    expect(sent[0]?.text).toContain("doesn't renew by itself");
    for (const at of [due + DAY, YEAR_END - 1, YEAR_END + 40 * DAY]) {
      setNow(at);
      expect((await run()).to).toEqual([]);
    }
  });

  it("a daily run can be a day late and the member is still told 30 days ahead", async () => {
    const someone = await member();
    setNow(due + DAY - 1);
    await run();
    const { app } = createAppContext(testEnv({ PAID_FROM }));
    expect((await paidStatus(app, someone.id, YEAR_END)).limited).toBe(true);
  });

  it.each(["refunded", "charged_back"] as const)("isn't sent for a payment that is %s", async (status) => {
    await member(status);
    setNow(due + DAY);
    expect((await run()).to).toEqual([]);
  });

  it("isn't sent when the payment is refunded or the account deleted just before", async () => {
    const [refunded, deleted] = [await member(), await member()];
    setNow(due);
    await db.update(purchase).set({ status: "refunded" }).where(eq(purchase.id, refunded.purchaseId));
    await db.delete(user).where(eq(user.id, deleted.id));
    expect((await run()).to).toEqual([]);
  });

  it("isn't sent to someone who already renewed, until their new year ends", async () => {
    const someone = await member();
    await addPayment(someone.id, due - DAY);
    setNow(due);
    expect((await run()).to).toEqual([]);
    setNow(Date.parse("2029-03-15T04:00:00Z") - 32 * DAY);
    expect((await run()).to).toEqual([someone.email]);
  });

  it("is the only email for a member first reachable after the year ended", async () => {
    const someone = await newAccount("paid");
    setNow(YEAR_END + 10 * DAY);
    const { sent } = await run();
    expect(sent.map(({ subject }) => subject)).toEqual(["Your Bowerkeep year ended on March 15, 2028"]);
    expect((await run()).to).toEqual([]);
    expect((await noticesOf(someone.id)).map(({ kind }) => kind)).toEqual([`renewal:${someone.purchaseId}`]);
  });

  it("says the year ended when it goes out late, and leaves 30 days from then", async () => {
    const someone = await member();
    setNow(YEAR_END + 5 * DAY + 4 * HOUR);
    const [email] = (await run()).sent;
    expect(email?.subject).toBe("Your Bowerkeep year ended on March 15, 2028");
    expect(email?.text).toContain("until April 19, 2028, 4:00 AM Eastern");
    const { app } = createAppContext(testEnv({ PAID_FROM }));
    expect((await paidStatus(app, someone.id, YEAR_END + 35 * DAY + 4 * HOUR - 1)).limited).toBe(false);
    expect((await paidStatus(app, someone.id, YEAR_END + 35 * DAY + 4 * HOUR)).limited).toBe(true);
  });
});

describe("when a send fails", () => {
  it("tries that account again on the next run, for as long as it takes, and the others go out", async () => {
    const [first, second] = [await newAccount(), await newAccount()];
    for (let day = 0; day < 7; day++) {
      setNow(FROM - 10 * DAY + day * DAY);
      const { to } = await run({ fail: ({ to }) => (to === first.email ? refusedBy("rejected") : undefined) });
      expect(to).toEqual(day === 0 ? [second.email] : []);
    }
    expect((await noticesOf(first.id))[0]).toMatchObject({ sentAt: null, claimedAt: null });
    setNow(FROM - 3 * DAY);
    expect((await run()).to).toEqual([first.email]);
    expect((await run()).to).toEqual([]);
    const { app } = createAppContext(testEnv({ PAID_FROM }));
    expect((await paidStatus(app, first.id, FROM + 27 * DAY - 1)).limited).toBe(false);
    expect((await paidStatus(app, first.id, FROM + 27 * DAY)).limited).toBe(true);
  });

  it.each(["app_limit", "total_limit", "key_refused", "unavailable"])(
    "stops the run on %s, which would fail for everyone, and tries all again next time",
    async (code) => {
      for (let i = 0; i < 3; i++) await newAccount();
      expect((await run({ fail: () => refusedBy(code, 429) })).tried).toHaveLength(1);
      expect((await run()).to).toHaveLength(3);
    },
  );

  it("stops after 3 refusals in one run", async () => {
    for (let i = 0; i < 5; i++) await newAccount();
    expect((await run({ fail: () => refusedBy("rejected") })).tried).toHaveLength(3);
    expect((await run()).to).toHaveLength(5);
  });

  it("asks once more with the same key when nobody knows whether it went out", async () => {
    const someone = await newAccount();
    const result = await run({ fail: (_, attempt) => (attempt === 1 ? refusedBy("no_answer", 504) : undefined) });
    expect(result.to).toEqual([someone.email]);
    expect(result.tried[0]?.idempotencyKey).toBeTruthy();
    expect(result.tried[1]?.idempotencyKey).toBe(result.tried[0]?.idempotencyKey);
    expect((await run()).to).toEqual([]);
  });

  it.each([refusedBy("no_answer", 504), refusedBy("unreachable", 503), refusedBy("rejected", 502), new Error("?")])(
    "never sends again, limits nobody and tells the owner when it stays unknown: %s",
    async (error) => {
      const someone = await newAccount();
      expect((await run({ fail: () => error })).tried).toHaveLength(2);
      await db.delete(opsFailure);
      setNow(OPEN + DAY);
      expect((await run()).tried).toEqual([]);
      expect(await failures()).toEqual([{ source: "billing_notice", key: "1 email may not have gone out" }]);
      const { app } = createAppContext(testEnv({ PAID_FROM }));
      expect((await paidStatus(app, someone.id, FROM + 300 * DAY)).limited).toBe(false);
    },
  );

  it.each(["rejected", "app_limit", "bad_message"])(
    "never sends again when the first try is unknown and the second is refused: %s",
    async (code) => {
      await newAccount();
      const fail: Fail = (_, attempt) => refusedBy(attempt === 1 ? "no_answer" : code);
      expect((await run({ fail })).tried).toHaveLength(2);
      setNow(OPEN + DAY);
      expect((await run()).tried).toEqual([]);
    },
  );

  it("never sends again when the run died between the send and its record", async () => {
    const someone = await newAccount();
    await db.$client.exec(
      "CREATE TRIGGER lose_record BEFORE UPDATE ON billing_notice WHEN NEW.sent_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'lost'); END",
    );
    try {
      expect((await run()).to).toEqual([someone.email]);
    } finally {
      await db.$client.exec("DROP TRIGGER lose_record");
    }
    setNow(OPEN + DAY);
    expect((await run()).tried).toEqual([]);
    expect(await failures()).toContainEqual({ source: "billing_notice", key: "1 email may not have gone out" });
  });
});

describe("many accounts", () => {
  it(`sends ${SENDS_PER_RUN} a run, renewals first, and reaches everyone`, async () => {
    const rows = Array.from({ length: SENDS_PER_RUN + 5 }, (_, i) => ({
      id: crypto.randomUUID(),
      name: "x",
      email: `many-${i}@example.test`,
      emailVerified: true,
    }));
    for (const row of rows) await db.insert(user).values(row);
    const first = await run();
    expect(first.to).toHaveLength(SENDS_PER_RUN);
    const second = await run();
    expect(new Set([...first.to, ...second.to]).size).toBe(rows.length);
    expect(second.to).toHaveLength(5);
  });

  it("two runs at once send each email once", async () => {
    for (let i = 0; i < 5; i++) await newAccount();
    const runs = await Promise.all([run(), run(), run()]);
    expect(runs.flatMap(({ to }) => to)).toHaveLength(5);
  });
});

describe("the daily job", () => {
  async function daily(paidFrom: unknown) {
    const sent: MailMessage[] = [];
    const MAIL = {
      send(message: MailMessage): Promise<MailResult> {
        sent.push(message);
        return Promise.resolve({ ok: true, id: "x" });
      },
    };
    const ctx = createExecutionContext();
    const env = testEnv({ PAID_FROM: paidFrom, MAIL, ADMIN_EMAILS: "owner@example.test" });
    // The scheduled time can be hours old when a run is late: the 30 days count from the real one.
    scheduled(createScheduledController({ scheduledTime: new Date(OPEN - 2 * DAY), cron: "0 8 * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    return sent.map(({ to }) => to).sort();
  }

  it("sends the notices after the summary, once, and only with a date", async () => {
    const someone = await newAccount();
    expect(await daily("")).toEqual(["owner@example.test"]);
    expect(await daily(PAID_FROM)).toEqual(["owner@example.test", someone.email].sort());
    expect(await daily(PAID_FROM)).toEqual(["owner@example.test"]);
    expect((await noticesOf(someone.id))[0]?.sentAt).toEqual(new Date(OPEN));
  });
});
