/** Accounts for the tests about paying: with payments, notices, and a session that outlives the moving clock. */
import { eq } from "drizzle-orm";
import { vi } from "vitest";

import { billingNotice, purchase, session, user } from "~/db/schema";

import { createAppContext, createSignedInUser } from "./helpers";

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const PAID_FROM = "2027-03-15";
/** Midnight Eastern on PAID_FROM: 04:00 UTC, because the clocks went forward the day before. */
export const FROM = Date.parse("2027-03-15T04:00:00Z");
export const PAID_IN_JANUARY = Date.parse("2027-01-20T15:00:00Z");
export const YEAR_END = Date.parse("2028-03-15T04:00:00Z");

/** Only the clock is fake. */
export const setNow = (at: number) => vi.useFakeTimers({ now: at, toFake: ["Date"] });

const db = () => createAppContext().app.db;
type Status = (typeof purchase.$inferInsert)["status"];

export async function addPayment(
  userId: string,
  at: number,
  status: Status = "paid",
  productId = "founding-year-2027",
) {
  const id = `pi_test${crypto.randomUUID().replaceAll("-", "")}`;
  await db()
    .insert(purchase)
    .values({ id, userId, productId, amountTotal: 9900, currency: "usd", status, createdAt: new Date(at) });
  return id;
}

export async function addNotice(userId: string, sentAt: number | null, kind = "paid-from", promisedUntil?: number) {
  await db()
    .insert(billingNotice)
    .values({
      userId,
      kind,
      claimedAt: sentAt === null ? null : new Date(sentAt),
      sentAt: sentAt === null ? null : new Date(sentAt),
      promisedUntil: promisedUntil === undefined ? null : new Date(promisedUntil),
    });
}

export const noticesOf = (userId: string) =>
  db().select().from(billingNotice).where(eq(billingNotice.userId, userId)).orderBy(billingNotice.kind);

/** An account with its payment, if any, recorded in January. */
export async function newAccount(payment?: Status, createdAt = Date.parse("2027-01-10T12:00:00Z")) {
  const email = `paid-${crypto.randomUUID()}@example.test`;
  const someone = await createSignedInUser(email);
  await db()
    .update(session)
    .set({ expiresAt: new Date(Date.now() + 2000 * DAY) })
    .where(eq(session.userId, someone.id));
  await db()
    .update(user)
    .set({ createdAt: new Date(createdAt) })
    .where(eq(user.id, someone.id));
  const purchaseId = payment ? await addPayment(someone.id, PAID_IN_JANUARY, payment) : "";
  return { ...someone, email, purchaseId };
}
