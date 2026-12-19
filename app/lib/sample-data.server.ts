/**
 * Sample data: one client with a shopping trip, added when an account's address is confirmed, so the first screen
 * shows what the ledger does. Every sample row carries `sample = true`: the admin usage counts leave them out, and
 * "Clear sample data" removes them. Written through `ownedBy`, like any of the user's rows.
 */
import { and, eq, inArray, or } from "drizzle-orm";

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

export async function hasSampleData(mine: OwnedQueries): Promise<boolean> {
  if (await mine.select(clientPurchase, { id: clientPurchase.id }, eq(clientPurchase.sample, true)).get()) return true;
  return Boolean(await mine.select(client, { id: client.id }, eq(client.sample, true)).get());
}

/**
 * Removes the sample purchases, then the sample clients and cards that nothing real uses. A real purchase logged
 * against the sample client keeps it (and its card) in place, as the user's own. Safe to run again if it stops half
 * way.
 */
export async function clearSampleData(db: Database, userId: string) {
  const mine = ownedBy(db, userId);
  await mine.delete(clientPurchase, eq(clientPurchase.sample, true));
  const [sampleClients, sampleCards] = await Promise.all([
    mine.select(client, { id: client.id }, eq(client.sample, true)),
    mine.select(card, { id: card.id }, eq(card.sample, true)),
  ]);
  if (sampleClients.length === 0 && sampleCards.length === 0) return;
  const ids = [...sampleClients.map((row) => row.id), ...sampleCards.map((row) => row.id)];
  // What real purchases still point at; the sample rows are few, so this is one small query.
  const used = await mine.select(
    clientPurchase,
    { clientId: clientPurchase.clientId, cardId: clientPurchase.cardId },
    or(inArray(clientPurchase.clientId, ids), inArray(clientPurchase.cardId, ids)),
  );
  const usedIds = new Set(used.flatMap((row) => [row.clientId, row.cardId]));
  const clientIds = sampleClients.map((row) => row.id).filter((id) => !usedIds.has(id));
  const cardIds = sampleCards.map((row) => row.id).filter((id) => !usedIds.has(id));
  if (clientIds.length > 0) await mine.delete(client, and(eq(client.sample, true), inArray(client.id, clientIds)));
  if (cardIds.length > 0) await mine.delete(card, and(eq(card.sample, true), inArray(card.id, cardIds)));
  // What a real purchase uses stays, and becomes the user's own: no longer sample data.
  await mine.update(client, { sample: false }, eq(client.sample, true));
  await mine.update(card, { sample: false }, eq(card.sample, true));
}
