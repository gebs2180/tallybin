/**
 * Sample data: one client with a shopping trip, added when an account's address is confirmed, so the first screen
 * shows what the ledger does. Every sample row carries `sample = true`: the admin usage counts leave them out, and
 * "Clear sample data" removes them, except what the user has made their own. Written through `ownedBy`, like any of
 * the user's rows.
 */
import { and, eq, inArray, isNotNull, notInArray } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { ownedBy, type OwnedQueries } from "../db/owned.server";
import { card, client, clientPurchase } from "../db/schema";

import { addDays } from "./ledger";
import { utcToday } from "./ledger.server";

/** Store names are generic on purpose: no other company's trademarks in sample data. */
const PURCHASES = [
  { item: "6 clear pantry bins", store: "Home goods store", cost: 8994, card: 0, status: "kept" },
  { item: "2 turntables, 11 in", store: "Big-box store", cost: 3198, card: 1, status: "kept" },
  { item: "4 wire baskets", store: "Discount home store", cost: 5596, card: 0, status: "to_return", returnIn: 5 },
  { item: "Label tape, 2 rolls", store: "Online order", cost: 1899, card: 0, status: "kept" },
  { item: "3 shoe racks", store: "Furniture store", cost: 4497, card: 1, status: "to_return", returnIn: 18 },
  { item: "Drawer dividers", store: "Home goods store", cost: 2400, card: 0, status: "undecided" },
] as const;

export const SAMPLE_CARDS = ["Sample Visa ··4821", "Sample Amex ··1007"] as const;

/**
 * Adds the sample client, cards and purchases for a new account. Does nothing when the account already has a client,
 * so it never mixes into real data.
 */
export async function addSampleData(db: Database, userId: string, today = utcToday()) {
  const mine = ownedBy(db, userId);
  if (await mine.select(client, { id: client.id }).get()) return;
  const clientId = crypto.randomUUID();
  const cardIds = SAMPLE_CARDS.map(() => crypto.randomUUID());
  const boughtOn = addDays(today, -2);
  await db.batch([
    mine.insert(client, { id: clientId, label: "The Parkers (sample)", project: "Pantry + mudroom", sample: true }),
    mine.insert(
      card,
      SAMPLE_CARDS.map((label, index) => ({ id: cardIds[index], label, sample: true })),
    ),
    mine.insert(
      clientPurchase,
      PURCHASES.map((row) => ({
        clientId,
        item: row.item,
        store: row.store,
        costCents: row.cost,
        cardId: cardIds[row.card] ?? null,
        boughtOn,
        status: row.status,
        returnBy: "returnIn" in row ? addDays(today, row.returnIn) : null,
        sample: true,
      })),
    ),
  ]);
}

/**
 * Whether there is sample data to clear: the sample client is still there. Sample purchases go when it does, and one
 * moved to a client of the user's own is theirs (`clearSampleData`).
 */
export async function hasSampleData(mine: OwnedQueries): Promise<boolean> {
  return Boolean(await mine.select(client, { id: client.id }, eq(client.sample, true)).get());
}

/**
 * Removes the purchases still on the sample client, then the sample clients and cards that nothing left uses. A sample
 * purchase the user moved to a client of their own stays, and so does a real one logged on the sample client; what they
 * use (client, card) stays with them, as the user's own. A moved purchase keeps its flag: nobody logged it, so it isn't
 * use (`usageCounts`), and with no sample client left nothing here can delete it.
 *
 * One batch, so one transaction: it clears everything or nothing, and a purchase moved or logged meanwhile can't fall
 * between a check and a delete.
 */
export async function clearSampleData(db: Database, userId: string) {
  const mine = ownedBy(db, userId);
  const onSampleClient = inArray(
    clientPurchase.clientId,
    mine.select(client, { id: client.id }, eq(client.sample, true)),
  );
  const usedClients = mine.select(clientPurchase, { id: clientPurchase.clientId });
  // Without the nulls: `not in` a list that holds a null matches nothing.
  const usedCards = mine.select(clientPurchase, { id: clientPurchase.cardId }, isNotNull(clientPurchase.cardId));
  await db.batch([
    mine.delete(clientPurchase, and(eq(clientPurchase.sample, true), onSampleClient)),
    mine.delete(client, and(eq(client.sample, true), notInArray(client.id, usedClients))),
    mine.delete(card, and(eq(card.sample, true), notInArray(card.id, usedCards))),
    mine.update(client, { sample: false }, eq(client.sample, true)),
    mine.update(card, { sample: false }, eq(card.sample, true)),
  ]);
}
