/**
 * The founding year, and what an account can do once the app is a paid app.
 *
 * Everything here starts at PAID_FROM (config.server.ts) and is worked out from the recorded payments, never stored.
 * Without a PAID_FROM there are no years, nobody is limited and nothing is read from the database.
 */
import { and, eq } from "drizzle-orm";
import { redirect } from "react-router";

import type { Database } from "../db/client.server";
import { ownedBy } from "../db/owned.server";
import { billingNotice, purchase } from "../db/schema";
import type { AppConfig } from "./config.server";
import { twelveMonthsAfter } from "./eastern-time";
import { FOUNDING_YEAR } from "./products";

/** Nobody is limited before this long after their own notice was sent (the terms promise 30 days). */
export const NOTICE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * `billing_notice.kind`: that the app becomes a paid app, for an account without a year and for a founding member, and
 * that the year a payment bought is about to end. The member's says there is nothing to pay, so it never limits them.
 */
export const PAID_FROM_NOTICE = "paid-from";
export const MEMBER_NOTICE = "paid-from-member";
export const renewalNotice = (purchaseId: string) => `renewal:${purchaseId}`;

export interface PaidYear {
  purchaseId: string;
  start: Date;
  /** The first moment after the year. */
  end: Date;
}

export interface PaidContext {
  db: Database;
  config: Pick<AppConfig, "paidFrom">;
}

/**
 * One year for each payment, oldest first. A year starts on PAID_FROM, when the payment was recorded, or when the
 * year before it ends, whichever is last: paying early never costs anyone a day.
 */
export function paidYears(paidFrom: Date, payments: readonly { id: string; createdAt: Date }[]): PaidYear[] {
  let earliest = paidFrom.getTime();
  return [...payments]
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map(({ id, createdAt }) => {
      const start = new Date(Math.max(earliest, createdAt.getTime()));
      const end = twelveMonthsAfter(start);
      earliest = end.getTime();
      return { purchaseId: id, start, end };
    });
}

/** The payments that give a year: refunded, charged-back and unfinished ones don't. */
export const GIVES_A_YEAR = and(eq(purchase.productId, FOUNDING_YEAR.id), eq(purchase.status, "paid"));

/**
 * The account's years, and whether it is limited: PAID_FROM has come, it has no current year, and 30 full days have
 * passed since the notice about it was sent. An account whose notice was never sent is never limited.
 */
export async function paidStatus(
  { db, config: { paidFrom } }: PaidContext,
  userId: string,
  now = Date.now(),
): Promise<{ years: PaidYear[]; limited: boolean }> {
  if (!paidFrom) return { years: [], limited: false };
  const mine = ownedBy(db, userId);
  const payments = await mine.select(purchase, { id: purchase.id, createdAt: purchase.createdAt }, GIVES_A_YEAR);
  const years = paidYears(paidFrom, payments);
  const last = years.at(-1);
  if (now < (last?.end ?? paidFrom).getTime()) return { years, limited: false };

  const kind = last ? renewalNotice(last.purchaseId) : PAID_FROM_NOTICE;
  const notice = await mine
    .select(
      billingNotice,
      { sentAt: billingNotice.sentAt, promisedUntil: billingNotice.promisedUntil },
      eq(billingNotice.kind, kind),
    )
    .get();
  if (!notice?.sentAt) return { years, limited: false };
  const until = Math.max(notice.sentAt.getTime() + NOTICE_MS, notice.promisedUntil?.getTime() ?? 0);
  return { years, limited: now >= until };
}

/**
 * For every form that adds to or changes the ledger, before it does: a limited account is sent to its account page,
 * which says why and what still works. Reading, downloading, feedback and deleting the account don't ask.
 */
export async function requireLedgerWrites(app: PaidContext, userId: string): Promise<void> {
  if ((await paidStatus(app, userId)).limited) throw redirect("/account", 303);
}
