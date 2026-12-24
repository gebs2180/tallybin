import { eq } from "drizzle-orm";

import type { OwnedQueries } from "../db/owned.server";
import { clientPurchase, purchase } from "../db/schema";
import { FOUNDING_YEAR } from "./products";

/** An account can take the founding offer once it is this old and has logged a real purchase. */
export const FOUNDING_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Midnight Eastern at the end of January 31, 2027: the first moment the offer is closed. */
export const FOUNDING_OFFER_ENDS_AT = Date.UTC(2027, 1, 1, 5);

/**
 * The payment link to offer this account, or null: no link is set (the offer is off), it is over, the account is
 * younger than seven days, it has logged only sample purchases, or it already has a founding year in any status.
 * The number on /admin (`qualifyForFoundingYear`, usage.server.ts) uses the same three account rules.
 */
export async function foundingOfferFor(
  url: string | undefined,
  mine: OwnedQueries,
  accountCreatedAt: Date,
  now = Date.now(),
): Promise<string | null> {
  if (!url || now >= FOUNDING_OFFER_ENDS_AT || now - accountCreatedAt.getTime() < FOUNDING_MIN_AGE_MS) return null;
  const [real, founding] = await Promise.all([
    mine.select(clientPurchase, { id: clientPurchase.id }, eq(clientPurchase.sample, false)).limit(1),
    mine.select(purchase, { id: purchase.id }, eq(purchase.productId, FOUNDING_YEAR.id)).limit(1),
  ]);
  return real.length > 0 && founding.length === 0 ? url : null;
}
