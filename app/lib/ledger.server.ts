/**
 * Ledger reads and writes for the signed-in organizer. Everything goes through `ownedBy`, so an id from a form or a
 * URL only ever matches the caller's own rows; a `client_id` or card named in a form is looked up through it before
 * a purchase points at it.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { OwnedQueries } from "../db/owned.server";
import { card, client, clientPurchase } from "../db/schema";

import { daysBetween, isCalendarDay, PurchaseInput, type PurchaseFields } from "./ledger";

/** Today as a UTC calendar day. */
export function utcToday(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * The organizer's own "today", sent by the page from her device's clock, when it is within a day of UTC's (every
 * time zone is); otherwise UTC's. Used for "returned on" and "invoiced on".
 */
export function localToday(sent: string, now = Date.now()): string {
  const utc = utcToday(now);
  return isCalendarDay(sent) && Math.abs(daysBetween(utc, sent)) <= 1 ? sent : utc;
}

/** At most this many rows on one page; more than any organizer's single client. */
const PAGE_LIMIT = 500;

export async function listClients(mine: OwnedQueries) {
  const [clients, totals] = await Promise.all([
    mine
      .select(client, {
        id: client.id,
        label: client.label,
        project: client.project,
        archivedAt: client.archivedAt,
        sample: client.sample,
      })
      .orderBy(desc(client.updatedAt))
      .limit(PAGE_LIMIT),
    mine
      .select(clientPurchase, {
        clientId: clientPurchase.clientId,
        purchases: sql<number>`count(*)`,
        toReturn: sql<number>`sum(case when ${clientPurchase.status} = 'to_return' then 1 else 0 end)`,
        owesCents: sql<number>`sum(case when ${clientPurchase.status} = 'kept' and ${clientPurchase.invoicedOn} is null then ${clientPurchase.costCents} else 0 end)`,
      })
      .groupBy(clientPurchase.clientId),
  ]);
  const byClient = new Map(totals.map((row) => [row.clientId, row]));
  return clients.map((row) => {
    const total = byClient.get(row.id);
    return {
      ...row,
      archived: row.archivedAt !== null,
      purchases: Number(total?.purchases ?? 0),
      toReturn: Number(total?.toReturn ?? 0),
      owesCents: Number(total?.owesCents ?? 0),
    };
  });
}

/** The caller's client with this id, or undefined (also for anyone else's). */
export async function findClient(mine: OwnedQueries, clientId: string) {
  if (!clientId) return undefined;
  return mine
    .select(
      client,
      {
        id: client.id,
        label: client.label,
        project: client.project,
        archivedAt: client.archivedAt,
        sample: client.sample,
      },
      eq(client.id, clientId),
    )
    .get();
}

export async function listCards(mine: OwnedQueries) {
  return mine.select(card, { id: card.id, label: card.label }).orderBy(asc(card.label)).limit(PAGE_LIMIT);
}

/** The caller's card with this label (any case), made when there is none. Null for no label. */
export async function cardIdFor(mine: OwnedQueries, label: string | null): Promise<string | null> {
  if (!label) return null;
  const existing = await mine.select(card, { id: card.id }, sql`lower(${card.label}) = lower(${label})`).get();
  if (existing) return existing.id;
  const id = crypto.randomUUID();
  await mine.insert(card, { id, label });
  return id;
}

const purchaseFields = {
  id: clientPurchase.id,
  clientId: clientPurchase.clientId,
  item: clientPurchase.item,
  store: clientPurchase.store,
  costCents: clientPurchase.costCents,
  cardId: clientPurchase.cardId,
  boughtOn: clientPurchase.boughtOn,
  status: clientPurchase.status,
  returnBy: clientPurchase.returnBy,
  returnedOn: clientPurchase.returnedOn,
  invoicedOn: clientPurchase.invoicedOn,
};

/** One client's purchases, newest day first, with each card's label. */
export async function listClientPurchases(mine: OwnedQueries, clientId: string) {
  const [rows, cards] = await Promise.all([
    mine
      .select(clientPurchase, purchaseFields, eq(clientPurchase.clientId, clientId))
      .orderBy(desc(clientPurchase.boughtOn), desc(clientPurchase.createdAt))
      .limit(PAGE_LIMIT),
    listCards(mine),
  ]);
  return withCardLabels(rows, cards);
}

function withCardLabels<T extends { cardId: string | null }>(rows: T[], cards: { id: string; label: string }[]) {
  const labels = new Map(cards.map((row) => [row.id, row.label]));
  return rows.map((row) => ({ ...row, card: row.cardId ? (labels.get(row.cardId) ?? null) : null }));
}

/** Everything still to return, across clients: soonest return-by day first, then those without one, oldest first. */
export async function listToReturn(mine: OwnedQueries) {
  const [rows, cards, clients] = await Promise.all([
    mine
      .select(clientPurchase, purchaseFields, eq(clientPurchase.status, "to_return"))
      .orderBy(
        sql`${clientPurchase.returnBy} is null`,
        asc(clientPurchase.returnBy),
        asc(clientPurchase.boughtOn),
        asc(clientPurchase.createdAt),
      )
      .limit(PAGE_LIMIT),
    listCards(mine),
    mine.select(client, { id: client.id, label: client.label }).limit(PAGE_LIMIT * 2),
  ]);
  const clientLabels = new Map(clients.map((row) => [row.id, row.label]));
  return withCardLabels(rows, cards).map((row) => ({ ...row, client: clientLabels.get(row.clientId) ?? "" }));
}

export async function findPurchase(mine: OwnedQueries, purchaseId: string) {
  if (!purchaseId) return undefined;
  const row = await mine.select(clientPurchase, purchaseFields, eq(clientPurchase.id, purchaseId)).get();
  if (!row) return undefined;
  const cardRow = row.cardId
    ? await mine.select(card, { label: card.label }, eq(card.id, row.cardId)).get()
    : undefined;
  return { ...row, card: cardRow?.label ?? null };
}

/** Columns for a purchase from the form: the card by label (made when new). */
async function purchaseColumns(mine: OwnedQueries, fields: PurchaseFields) {
  return {
    item: fields.item,
    store: fields.store,
    costCents: fields.cost,
    cardId: await cardIdFor(mine, fields.card),
    boughtOn: fields.boughtOn,
    status: fields.status,
    returnBy: fields.returnBy,
    returnedOn: fields.returnedOn,
  };
}

/** Adds a purchase to the caller's client. False when the client isn't theirs. */
export async function addPurchase(mine: OwnedQueries, clientId: string, fields: PurchaseFields): Promise<boolean> {
  if (!(await findClient(mine, clientId))) return false;
  await mine.insert(clientPurchase, { clientId, ...(await purchaseColumns(mine, fields)) });
  await touchClient(mine, clientId);
  return true;
}

/** Changes the caller's purchase, and moves it to another of their clients when asked. False when either isn't theirs. */
export async function updatePurchase(
  mine: OwnedQueries,
  purchaseId: string,
  clientId: string,
  fields: PurchaseFields,
): Promise<boolean> {
  const [existing, target] = await Promise.all([findPurchase(mine, purchaseId), findClient(mine, clientId)]);
  if (!existing || !target) return false;
  await mine.update(
    clientPurchase,
    { clientId, ...(await purchaseColumns(mine, fields)) },
    eq(clientPurchase.id, purchaseId),
  );
  await touchClient(mine, clientId);
  return true;
}

/** Sets a purchase's status from the quick picker. A return gets today's day; leaving "returned" clears it. */
export async function setPurchaseStatus(
  mine: OwnedQueries,
  clientId: string,
  purchaseId: string,
  status: PurchaseFields["status"],
  today: string,
) {
  await mine.update(
    clientPurchase,
    {
      status,
      returnedOn: status === "returned" ? sql`coalesce(${clientPurchase.returnedOn}, ${today})` : null,
    } as never,
    and(eq(clientPurchase.id, purchaseId), eq(clientPurchase.clientId, clientId)),
  );
}

/**
 * Marks the listed kept, not yet invoiced purchases of one client as invoiced today. Only the ids the page showed
 * are marked, so an item kept since the copy isn't swept in. Returns how many it marked.
 */
export async function markInvoiced(mine: OwnedQueries, clientId: string, purchaseIds: string[], today: string) {
  const ids = [...new Set(purchaseIds)].slice(0, PAGE_LIMIT);
  let marked = 0;
  // D1 binds at most 100 parameters per statement: mark the ids in chunks.
  for (let start = 0; start < ids.length; start += INVOICE_CHUNK) {
    const rows = await mine
      .update(
        clientPurchase,
        { invoicedOn: today },
        and(
          eq(clientPurchase.clientId, clientId),
          inArray(clientPurchase.id, ids.slice(start, start + INVOICE_CHUNK)),
          eq(clientPurchase.status, "kept"),
          isNull(clientPurchase.invoicedOn),
        ),
      )
      .returning({ id: clientPurchase.id });
    marked += rows.length;
  }
  return marked;
}

/** Ids per "Mark as invoiced" statement, well under D1's 100 bound parameters. */
const INVOICE_CHUNK = 80;

/** Puts an invoiced purchase back on what the client owes. */
export async function unmarkInvoiced(mine: OwnedQueries, clientId: string, purchaseId: string) {
  await mine.update(
    clientPurchase,
    { invoicedOn: null },
    and(eq(clientPurchase.id, purchaseId), eq(clientPurchase.clientId, clientId), isNotNull(clientPurchase.invoicedOn)),
  );
}

/** Moves the client to the top of the list. */
export async function touchClient(mine: OwnedQueries, clientId: string) {
  await mine.update(client, { updatedAt: new Date() }, eq(client.id, clientId));
}

/** How far a return-by day is from today: negative when it has passed. */
export function daysLeft(returnBy: string | null, today: string): number | null {
  return returnBy ? daysBetween(today, returnBy) : null;
}

/** Stores the caller has used, for the store field's suggestions. */
export async function listStores(mine: OwnedQueries) {
  const rows = await mine
    .select(clientPurchase, { store: clientPurchase.store }, sql`${clientPurchase.store} <> ''`)
    .groupBy(clientPurchase.store)
    .orderBy(asc(clientPurchase.store))
    .limit(100);
  return rows.map((row) => row.store);
}

/** The purchase form's fields, read and checked. */
export function readPurchaseForm(form: FormData) {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" ? value : "";
  };
  return PurchaseInput.safeParse({
    item: text("item"),
    store: text("store"),
    cost: text("cost"),
    card: text("card"),
    boughtOn: text("boughtOn"),
    status: text("status"),
    returnBy: text("returnBy"),
    returnedOn: text("returnedOn"),
  });
}
