/** The owner's usage counts for /admin (requireAdmin guards the page): counts across all users, nothing else. */
import { and, count, countDistinct, eq, getTableName, gt, gte, lte, notExists, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import type { Database } from "../db/client.server";
import { USER_OWNED_TABLES, type OwnedTable } from "../db/owned.server";
import { clientPurchase, foundingOffer, purchase, user, userActivity } from "../db/schema";
import { utcDay } from "./activity.server";
import { FOUNDING_MIN_AGE_MS, FOUNDING_WINDOW_MS } from "./founding-offer.server";
import { FOUNDING_YEAR } from "./products";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The first-version pass mark's window: a real purchase within this many days of the account's creation. */
export const PASS_MARK_DAYS = 14;

/** Accounts by how many days they've been active. "0" is an account that never loaded a page signed in. */
export const ACTIVE_DAY_BUCKETS = [
  { label: "0", min: 0, max: 0 },
  { label: "1", min: 1, max: 1 },
  { label: "2–4", min: 2, max: 4 },
  { label: "5–9", min: 5, max: 9 },
  { label: "10+", min: 10, max: Number.POSITIVE_INFINITY },
] as const;

/**
 * The owner's view of use, for a first version's pass mark: counts across all users and nothing else. No emails, no
 * names, no row content, and nothing per user.
 */
export async function usageCounts(db: Database, now = Date.now()) {
  const sinceDay = (days: number) => utcDay(now - (days - 1) * DAY_MS);
  const activeSince = (days: number) =>
    db
      .select({ total: count() })
      .from(userActivity)
      .where(gte(userActivity.lastActiveDay, sinceDay(days)))
      .get();

  const noFoundingYear = notExists(
    db
      .select({ id: purchase.id })
      .from(purchase)
      .where(and(eq(purchase.userId, user.id), eq(purchase.productId, FOUNDING_YEAR.id))),
  );

  const [accounts, confirmed, today, week, month, byDays, tables, passMark, founding, openOffers] = await Promise.all([
    db.select({ total: count() }).from(user).get(),
    db.select({ total: count() }).from(user).where(eq(user.emailVerified, true)).get(),
    activeSince(1),
    activeSince(7),
    activeSince(30),
    db
      .select({ activeDays: userActivity.activeDays, accounts: count() })
      .from(userActivity)
      .groupBy(userActivity.activeDays),
    Promise.all(
      Object.values(USER_OWNED_TABLES).map(async (table: OwnedTable) => {
        // Sample data (app/lib/sample-data.server.ts) isn't use: leave it out.
        const sample = (table as OwnedTable & { sample?: SQLiteColumn }).sample;
        const row = await db
          .select({ rows: count(), owners: countDistinct(table.userId) })
          .from(table)
          .where(sample ? eq(sample, false) : undefined)
          .get();
        return { table: getTableName(table), rows: row?.rows ?? 0, accounts: row?.owners ?? 0 };
      }),
    ),
    // Accounts that logged a real (not sample) purchase within PASS_MARK_DAYS of being created.
    db
      .select({ total: countDistinct(clientPurchase.userId) })
      .from(clientPurchase)
      .innerJoin(user, eq(user.id, clientPurchase.userId))
      .where(
        and(
          eq(clientPurchase.sample, false),
          sql`${clientPurchase.createdAt} <= ${user.createdAt} + ${PASS_MARK_DAYS * DAY_MS}`,
        ),
      )
      .get(),
    // Accounts the founding offer is for (app/lib/founding-offer.server.ts), whether or not it is on, or over for them.
    db
      .select({ total: countDistinct(clientPurchase.userId) })
      .from(clientPurchase)
      .innerJoin(user, eq(user.id, clientPurchase.userId))
      .where(
        and(eq(clientPurchase.sample, false), lte(user.createdAt, new Date(now - FOUNDING_MIN_AGE_MS)), noFoundingYear),
      )
      .get(),
    // Accounts the offer has appeared to, whose 14 days are still running. The payment link can be deactivated at 0, but
    // only with FOUNDING_OFFER_CLOSING "true": otherwise another account's days can start the next minute.
    db
      .select({ total: count() })
      .from(foundingOffer)
      .innerJoin(user, eq(user.id, foundingOffer.userId))
      .where(and(gt(foundingOffer.firstShownAt, new Date(now - FOUNDING_WINDOW_MS)), noFoundingYear))
      .get(),
  ]);

  const total = accounts?.total ?? 0;
  const withActivity = byDays.reduce((sum, row) => sum + row.accounts, 0);
  const activeDays = ACTIVE_DAY_BUCKETS.map(({ label, min, max }) => ({
    label,
    accounts:
      min === 0
        ? Math.max(0, total - withActivity)
        : byDays
            .filter((row) => row.activeDays >= min && row.activeDays <= max)
            .reduce((s, row) => s + row.accounts, 0),
  }));

  return {
    accounts: total,
    confirmedAccounts: confirmed?.total ?? 0,
    activeToday: today?.total ?? 0,
    activeLast7Days: week?.total ?? 0,
    activeLast30Days: month?.total ?? 0,
    totalActiveDays: byDays.reduce((sum, row) => sum + row.activeDays * row.accounts, 0),
    activeDays,
    tables,
    realPurchaseWithin14Days: passMark?.total ?? 0,
    qualifyForFoundingYear: founding?.total ?? 0,
    openFoundingOffers: openOffers?.total ?? 0,
  };
}
