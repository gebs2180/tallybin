/**
 * Ledger data for journeys that don't start from an empty account. Seeded through the app's own forms' endpoints,
 * as the signed-in user, so every row is one the app itself wrote. Journeys that are about adding data use the
 * pages instead (journeys/ledger.spec.ts).
 */
import type { Page } from "@playwright/test";

import { expect, test } from "./fixtures.ts";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Today as the pages count it. The browser runs in UTC (playwright.config.ts), like the server. */
export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A day as the pages show it: "Dec 20", with the year only when it isn't this year. */
export function shownDay(day: string, from = today()): string {
  const [year = "", month = "", date = ""] = day.split("-");
  const short = `${MONTHS[Number(month) - 1]} ${Number(date)}`;
  return year === from.slice(0, 4) ? short : `${short}, ${year}`;
}

export interface PurchaseSeed {
  item: string;
  cost: string;
  status: "undecided" | "kept" | "to_return" | "returned";
  store?: string;
  card?: string;
  returnBy?: string;
}

async function post(page: Page, path: string, form: Record<string, string>) {
  const origin = test.info().project.use.baseURL ?? "";
  return page.request.post(path, { form, headers: { Origin: origin }, maxRedirects: 0 });
}

/** Removes the sample client a new account starts with. */
export async function clearSample(page: Page): Promise<void> {
  const response = await post(page, "/dashboard", { intent: "clear-sample" });
  expect(response.status(), "seeding: clear the sample data").toBe(200);
}

/** Adds a client and returns its page's path, "/clients/<id>". */
export async function addClient(page: Page, label: string, project = ""): Promise<string> {
  const response = await post(page, "/dashboard", { intent: "add-client", label, project });
  expect(response.status(), `seeding: add the client ${label}`).toBe(303);
  const path = response.headers().location ?? "";
  expect(path, "seeding: the new client's page").toMatch(/^\/clients\/[0-9a-f-]{36}$/);
  return path;
}

export async function logPurchase(page: Page, clientPath: string, purchase: PurchaseSeed): Promise<void> {
  const response = await post(page, `${clientPath}/purchases/new`, {
    intent: "save",
    item: purchase.item,
    cost: purchase.cost,
    store: purchase.store ?? "",
    card: purchase.card ?? "",
    boughtOn: today(),
    status: purchase.status,
    returnBy: purchase.returnBy ?? "",
    returnedOn: "",
  });
  expect(response.status(), `seeding: log ${purchase.item}`).toBe(303);
}

export const MAPLE = {
  client: "Maple Street",
  project: "Garage",
  store: "Hardware store",
  card: "Test Visa ··1234",
} as const;

/**
 * The account journeys/ledger.spec.ts builds by hand: no sample data, one client ("Maple Street", "Garage") and
 * three purchases bought today on one card. Shelf liner $42.50 kept, Drawer bins $18.25 to return in 10 days,
 * Wall hooks $7.05 kept: $67.80 in all, $18.25 to return, $49.55 owed.
 */
export async function seedMapleStreet(page: Page): Promise<{ clientPath: string; returnBy: string }> {
  await clearSample(page);
  const clientPath = await addClient(page, MAPLE.client, MAPLE.project);
  const returnBy = addDays(today(), 10);
  const shared = { store: MAPLE.store, card: MAPLE.card };
  await logPurchase(page, clientPath, { ...shared, item: "Shelf liner", cost: "42.50", status: "kept" });
  await logPurchase(page, clientPath, { ...shared, item: "Drawer bins", cost: "18.25", status: "to_return", returnBy });
  await logPurchase(page, clientPath, { ...shared, item: "Wall hooks", cost: "7.05", status: "kept" });
  return { clientPath, returnBy };
}
