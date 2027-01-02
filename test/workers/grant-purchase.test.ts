/** The SQL behind `npm run purchase:grant`, run against a real D1, and what the script then tells the owner. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { paymentRevocation, purchase } from "~/db/schema";
import { hasPaidPurchase } from "~/lib/payments.server";

import {
  buildGrantSql,
  buildMoveSql,
  buildRevokeSql,
  grantOutcome,
  moveOutcome,
  READ_BACK_SQL,
  revokeOutcome,
  type ReadBackRow,
} from "../../scripts/lib/grant-sql";
import { createAppContext, createSignedInUser } from "./helpers";

const { app } = createAppContext();
const newPaymentId = () => `pi_test${crypto.randomUUID().replaceAll("-", "")}`;
const newEmail = () => `grant-${crypto.randomUUID()}@example.test`;

const run = async (sql: string) => {
  for (const statement of sql.trim().split("\n")) await app.env.DB.prepare(statement).run();
};
const readBack = async () => (await app.env.DB.prepare(READ_BACK_SQL).all<ReadBackRow>()).results;

async function grant(email: string, paymentId: string, now = Date.now()) {
  await run(buildGrantSql({ email, paymentId, now }));
  return grantOutcome(await readBack(), { email, paymentId }).result;
}
async function revoke(paymentId: string) {
  await run(buildRevokeSql({ paymentId, now: Date.now() }));
  return revokeOutcome(await readBack(), { paymentId }).result;
}
async function move(from: string, to: string, paymentId: string, now = Date.now()) {
  await run(buildMoveSql({ from, to, paymentId, now }));
  return moveOutcome(await readBack(), { from, to, paymentId, now }).result;
}
const rowsFor = (paymentId: string) => app.db.select().from(purchase).where(eq(purchase.paymentIntentId, paymentId));

describe("purchase:grant", () => {
  it("records one paid founding year, however often it runs", async () => {
    const email = newEmail();
    const member = await createSignedInUser(email);
    const paymentId = newPaymentId();
    expect(await hasPaidPurchase(app.db, member.id, "founding-year-2027")).toBe(false);
    expect(await grant(` ${email.toUpperCase()} `, paymentId, 1_798_000_000_000)).toBe("recorded");
    expect(await grant(email, paymentId)).toBe("recorded");
    expect(await rowsFor(paymentId)).toEqual([
      {
        id: paymentId,
        paymentIntentId: paymentId,
        userId: member.id,
        productId: "founding-year-2027",
        amountTotal: 9900,
        currency: "usd",
        status: "paid",
        createdAt: new Date(1_798_000_000_000),
        updatedAt: new Date(1_798_000_000_000),
      },
    ]);
    expect(await hasPaidPurchase(app.db, member.id, "founding-year-2027")).toBe(true);
  });

  it("refuses an address no account has", async () => {
    const paymentId = newPaymentId();
    expect(await grant(newEmail(), paymentId)).toBe("no-account");
    expect(await rowsFor(paymentId)).toEqual([]);
  });

  it.each(["", "cs_live_abc", "pi_", "pi_abc'; DROP TABLE purchase; --", "pi_abc def", "pi_abc\npi_def", "PI_abc"])(
    "refuses %j as a payment id",
    (paymentId) => {
      expect(() => buildGrantSql({ email: "someone@example.test", paymentId, now: 1 })).toThrow(/pi_/);
      expect(() => buildRevokeSql({ paymentId, now: 1 })).toThrow(/pi_/);
    },
  );

  it("refuses a payment already recorded for another account", async () => {
    const [first, second] = [newEmail(), newEmail()];
    await createSignedInUser(first);
    const other = await createSignedInUser(second);
    const paymentId = newPaymentId();
    await grant(first, paymentId, 1_798_000_000_000);
    const before = await rowsFor(paymentId);
    expect(await grant(second, paymentId)).toBe("other-purchase");
    expect(await rowsFor(paymentId)).toEqual(before);
    expect(await hasPaidPurchase(app.db, other.id, "founding-year-2027")).toBe(false);
  });

  it("refuses a payment that a checkout purchase already carries", async () => {
    const email = newEmail();
    const buyer = await createSignedInUser(email);
    const paymentId = newPaymentId();
    await app.db.insert(purchase).values({
      id: `cs_test_${crypto.randomUUID()}`,
      userId: buyer.id,
      productId: "example-product",
      amountTotal: 500,
      currency: "usd",
      status: "paid",
      paymentIntentId: paymentId,
    });
    expect(await grant(email, paymentId)).toBe("other-purchase");
    expect(await revoke(paymentId)).toBe("other-purchase");
    expect(await rowsFor(paymentId)).toMatchObject([{ productId: "example-product", status: "paid" }]);
  });

  it("revokes for good: granting the same payment again leaves it refunded and says so", async () => {
    const email = newEmail();
    const member = await createSignedInUser(email);
    const paymentId = newPaymentId();
    await grant(email, paymentId);
    expect(await revoke(paymentId)).toBe("revoked");
    expect(await rowsFor(paymentId)).toMatchObject([{ status: "refunded" }]);
    expect(await hasPaidPurchase(app.db, member.id, "founding-year-2027")).toBe(false);

    await run(buildGrantSql({ email, paymentId, now: Date.now() }));
    const outcome = grantOutcome(await readBack(), { email, paymentId });
    expect(outcome).toMatchObject({ result: "stays-revoked", ok: false });
    expect(outcome.message).toContain("refunded");
    expect(await rowsFor(paymentId)).toMatchObject([{ status: "refunded" }]);
    expect(await revoke(paymentId)).toBe("revoked");
  });

  it("refuses a payment Stripe already reported refunded or lost to a dispute", async () => {
    const email = newEmail();
    await createSignedInUser(email);
    const paymentId = newPaymentId();
    await app.db.insert(paymentRevocation).values({
      paymentIntentId: paymentId,
      status: "refunded",
      stripeEventId: `evt_${crypto.randomUUID()}`,
    });
    expect(await grant(email, paymentId)).toBe("payment-revoked");
    expect(await rowsFor(paymentId)).toEqual([]);
  });

  it("keeps a lost dispute as it is, and says when there is nothing to revoke", async () => {
    const email = newEmail();
    await createSignedInUser(email);
    const paymentId = newPaymentId();
    await grant(email, paymentId);
    await app.db.update(purchase).set({ status: "charged_back" }).where(eq(purchase.id, paymentId));
    expect(await revoke(paymentId)).toBe("revoked");
    expect(await rowsFor(paymentId)).toMatchObject([{ status: "charged_back" }]);
    expect(await revoke(newPaymentId())).toBe("not-found");
  });

  it("notices a revoke that didn't run", async () => {
    const email = newEmail();
    await createSignedInUser(email);
    const paymentId = newPaymentId();
    await grant(email, paymentId);
    expect(revokeOutcome(await readBack(), { paymentId })).toMatchObject({ result: "still-paid", ok: false });
  });

  it("never repeats what was typed", async () => {
    const email = newEmail();
    await createSignedInUser(email);
    const paymentId = newPaymentId();
    const messages = [grantOutcome(await readBack(), { email, paymentId }).message];
    await run(buildGrantSql({ email, paymentId, now: 1 }));
    messages.push(grantOutcome(await readBack(), { email, paymentId }).message);
    messages.push(revokeOutcome(await readBack(), { paymentId }).message);
    for (const message of messages) {
      expect(message).not.toContain(email);
      expect(message).not.toContain(paymentId);
    }
  });
});

describe("purchase:grant --move", () => {
  const RECORDED_AT = 1_798_000_000_000;
  const MOVED_AT = 1_798_000_060_000;
  const isMember = (userId: string) => hasPaidPurchase(app.db, userId, "founding-year-2027");

  async function wrongAndRight() {
    const [from, to, paymentId] = [newEmail(), newEmail(), newPaymentId()];
    const wrong = await createSignedInUser(from);
    const right = await createSignedInUser(to);
    await grant(from, paymentId, RECORDED_AT);
    return { from, to, paymentId, wrong, right };
  }

  it("moves the payment, and running it again changes nothing", async () => {
    const { from, to, paymentId, wrong, right } = await wrongAndRight();
    expect(await move(` ${from.toUpperCase()} `, ` ${to.toUpperCase()} `, paymentId, MOVED_AT)).toBe("moved");
    const moved = await rowsFor(paymentId);
    expect(moved).toEqual([
      {
        id: paymentId,
        paymentIntentId: paymentId,
        userId: right.id,
        productId: "founding-year-2027",
        amountTotal: 9900,
        currency: "usd",
        status: "paid",
        createdAt: new Date(RECORDED_AT),
        updatedAt: new Date(MOVED_AT),
      },
    ]);
    expect(await isMember(wrong.id)).toBe(false);
    expect(await isMember(right.id)).toBe(true);

    expect(await move(from, to, paymentId)).toBe("already-there");
    expect(await rowsFor(paymentId)).toEqual(moved);
  });

  it("changes nothing when the payment isn't on the account named as wrong", async () => {
    const { to, paymentId, wrong, right } = await wrongAndRight();
    const third = newEmail();
    await createSignedInUser(third);
    const before = await rowsFor(paymentId);
    for (const notIt of [third, newEmail()]) {
      await run(buildMoveSql({ from: notIt, to, paymentId, now: MOVED_AT }));
      const outcome = moveOutcome(await readBack(), { from: notIt, to, paymentId, now: MOVED_AT });
      expect(outcome).toMatchObject({ ok: false, result: "not-on-wrong-account" });
      expect(outcome.message).toContain("isn't recorded on the account you gave as the wrong one");
    }
    expect(await rowsFor(paymentId)).toEqual(before);
    expect(await isMember(wrong.id)).toBe(true);
    expect(await isMember(right.id)).toBe(false);
  });

  it("changes nothing when no account has the right address, or the payment was never recorded", async () => {
    const { from, to, paymentId } = await wrongAndRight();
    const before = await rowsFor(paymentId);
    expect(await move(from, newEmail(), paymentId)).toBe("not-moved");
    expect(await rowsFor(paymentId)).toEqual(before);
    expect(await move(from, to, newPaymentId())).toBe("not-found");
  });

  it.each(["refunded", "charged_back"] as const)("doesn't move a payment that is %s", async (status) => {
    const { from, to, paymentId, right } = await wrongAndRight();
    await app.db.update(purchase).set({ status }).where(eq(purchase.id, paymentId));
    const before = await rowsFor(paymentId);
    expect(await move(from, to, paymentId)).toBe("stays-revoked");
    expect(await rowsFor(paymentId)).toEqual(before);
    expect(await isMember(right.id)).toBe(false);
  });

  it("doesn't move a checkout purchase, or a payment left by a deleted account", async () => {
    const { from, to, paymentId, wrong } = await wrongAndRight();
    const checkoutPayment = newPaymentId();
    await app.db.insert(purchase).values({
      id: `cs_test_${crypto.randomUUID()}`,
      userId: wrong.id,
      productId: "example-product",
      amountTotal: 500,
      currency: "usd",
      status: "paid",
      paymentIntentId: checkoutPayment,
    });
    expect(await move(from, to, checkoutPayment)).toBe("other-purchase");
    expect(await rowsFor(checkoutPayment)).toMatchObject([{ userId: wrong.id }]);

    await app.db.update(purchase).set({ userId: null }).where(eq(purchase.id, paymentId));
    expect(await move(from, to, paymentId)).toBe("not-on-wrong-account");
    expect(await rowsFor(paymentId)).toMatchObject([{ userId: null }]);
  });

  it("says when the right account now has two founding years", async () => {
    const { from, to, paymentId } = await wrongAndRight();
    await grant(to, newPaymentId());
    await run(buildMoveSql({ from, to, paymentId, now: MOVED_AT }));
    expect(moveOutcome(await readBack(), { from, to, paymentId, now: MOVED_AT })).toMatchObject({
      ok: true,
      message: expect.stringContaining("2 paid founding years") as string,
    });
  });

  it("never says it moved a payment when the two addresses were given the wrong way round", async () => {
    const { from, to, paymentId } = await wrongAndRight();
    const before = await rowsFor(paymentId);
    await run(buildMoveSql({ from: to, to: from, paymentId, now: MOVED_AT }));
    const outcome = moveOutcome(await readBack(), { from: to, to: from, paymentId, now: MOVED_AT });
    expect(outcome).toMatchObject({ ok: false, result: "already-there" });
    expect(outcome.message).toContain("Nothing changed");
    expect(outcome.message).toContain("the other way round");
    expect(await rowsFor(paymentId)).toEqual(before);
  });

  it("says when the wrong account still has another founding year", async () => {
    const { from, to, paymentId } = await wrongAndRight();
    await grant(from, newPaymentId());
    await run(buildMoveSql({ from, to, paymentId, now: MOVED_AT }));
    expect(moveOutcome(await readBack(), { from, to, paymentId, now: MOVED_AT })).toMatchObject({
      ok: true,
      message: expect.stringContaining("The wrong account still has another paid founding year") as string,
    });
  });

  it("refuses a bad payment id, and the same address twice", () => {
    const [from, to, now] = ["a@example.test", "b@example.test", 1];
    expect(() => buildMoveSql({ from, to, paymentId: "cs_live_abc", now })).toThrow(/pi_/);
    expect(() => buildMoveSql({ from, to: " A@example.test", paymentId: newPaymentId(), now })).toThrow(/same/);
  });

  it("never repeats what was typed", async () => {
    const { from, to, paymentId } = await wrongAndRight();
    const messages = [moveOutcome(await readBack(), { from, to, paymentId, now: 1 }).message];
    await run(buildMoveSql({ from, to, paymentId, now: 1 }));
    messages.push(moveOutcome(await readBack(), { from, to, paymentId, now: 1 }).message);
    messages.push(moveOutcome(await readBack(), { from: newEmail(), to: from, paymentId, now: 1 }).message);
    messages.push(moveOutcome([], { from, to, paymentId, now: 1 }).message);
    for (const message of messages) for (const typed of [from, to, paymentId]) expect(message).not.toContain(typed);
  });
});

describe("a payment refunded before it was recorded", () => {
  it("is told to be recorded first, and then revoking it leaves a refunded year", async () => {
    const email = newEmail();
    const buyer = await createSignedInUser(email);
    const paymentId = newPaymentId();
    await run(buildRevokeSql({ paymentId, now: 1 }));
    const outcome = revokeOutcome(await readBack(), { paymentId });
    expect(outcome).toMatchObject({ ok: false, result: "not-found" });
    expect(outcome.message).toContain("record it first");
    expect(await grant(email, paymentId)).toBe("recorded");
    expect(await revoke(paymentId)).toBe("revoked");
    expect(await rowsFor(paymentId)).toMatchObject([{ userId: buyer.id, status: "refunded" }]);
  });

  it("isn't told to record one Stripe already reported refunded, because that is refused", async () => {
    const email = newEmail();
    await createSignedInUser(email);
    const paymentId = newPaymentId();
    await app.db
      .insert(paymentRevocation)
      .values({ paymentIntentId: paymentId, status: "refunded", stripeEventId: `evt_${paymentId}` });
    expect(await grant(email, paymentId)).toBe("payment-revoked");
    const outcome = revokeOutcome(await readBack(), { paymentId });
    expect(outcome).toMatchObject({ ok: false, result: "not-found" });
    expect(outcome.message).toContain("it can't be recorded");
    expect(outcome.message).not.toContain("record it first");
  });
});
