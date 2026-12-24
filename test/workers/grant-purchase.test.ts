/** The SQL behind `npm run purchase:grant`, run against a real D1, and what the script then tells the owner. */
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { paymentRevocation, purchase } from "~/db/schema";
import { hasPaidPurchase } from "~/lib/payments.server";

import {
  buildGrantSql,
  buildRevokeSql,
  grantOutcome,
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
