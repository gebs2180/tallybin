import { eq } from "drizzle-orm";

import type { OwnedQueries } from "../db/owned.server";
import { clientPurchase, foundingOffer, purchase } from "../db/schema";
import { reportError } from "./observability.server";
import { FOUNDING_YEAR } from "./products";

const DAY_MS = 24 * 60 * 60 * 1000;

/** An account can take the founding offer once it is this old and has logged a real purchase. */
export const FOUNDING_MIN_AGE_MS = 7 * DAY_MS;
/** How long the offer stays open to an account, from the moment it first appeared to that account. */
export const FOUNDING_WINDOW_MS = 14 * DAY_MS;

export interface OpenFoundingOffer {
  /** The payment link. */
  url: string;
  /** When this account's offer closes, in words. Made here, so the page shows the same text before and after it loads. */
  endsAt: string;
}

const endFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "long",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "January 29, 2027, 3:15 PM Eastern". Seconds are dropped, so the offer never closes before the time shown. */
function endInWords(endsAt: number): string {
  const part = Object.fromEntries(endFormat.formatToParts(endsAt).map(({ type, value }) => [type, value]));
  return `${part.month} ${part.day}, ${part.year}, ${part.hour}:${part.minute} ${part.dayPeriod} Eastern`;
}

/**
 * The offer to show this account, or null: no link is set (the offer is off), the account is younger than seven days,
 * it has no real purchase (sample ones don't count), it already has a founding year in any status, or its 14 days are
 * over. The number on /admin (`qualifyForFoundingYear`, usage.server.ts) uses the same three account rules.
 *
 * The 14 days start the first time this returns an offer, never before the card could be seen. That moment is stored
 * once per account and never changed, so deleting purchases or turning the offer off and on doesn't restart or move it.
 * `mayStart` false: an account already shown the offer keeps its days, and no account's days start.
 */
export async function foundingOfferFor(
  url: string | undefined,
  mine: OwnedQueries,
  accountCreatedAt: Date,
  mayStart: boolean,
  now = Date.now(),
): Promise<OpenFoundingOffer | null> {
  if (!url || now - accountCreatedAt.getTime() < FOUNDING_MIN_AGE_MS) return null;
  const firstShown = () => mine.select(foundingOffer, { at: foundingOffer.firstShownAt }).get();
  const [real, founding, earlier] = await Promise.all([
    mine.select(clientPurchase, { id: clientPurchase.id }, eq(clientPurchase.sample, false)).limit(1),
    mine.select(purchase, { id: purchase.id }, eq(purchase.productId, FOUNDING_YEAR.id)).limit(1),
    firstShown(),
  ]);
  if (real.length === 0 || founding.length > 0) return null;

  let shown = earlier;
  if (!shown) {
    if (!mayStart) return null;
    try {
      // Two tabs can get here together: the first row stays, and both read it back.
      await mine.insert(foundingOffer, { firstShownAt: new Date(now) }).onConflictDoNothing();
      shown = await firstShown();
    } catch (error) {
      // No card without its closing time, but the client list still loads. The next visit tries again.
      reportError(error, { during: "founding_offer.first_shown" });
      return null;
    }
  }
  if (!shown) return null;
  const endsAt = shown.at.getTime() + FOUNDING_WINDOW_MS;
  return now < endsAt ? { url, endsAt: endInWords(endsAt) } : null;
}
