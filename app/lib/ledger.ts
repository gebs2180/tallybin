/**
 * The ledger's shared rules: what a valid entry is, and how money, dates and statuses read. Used by the server
 * (app/lib/ledger.server.ts, the routes' actions) and the pages alike.
 */
import { z } from "zod";

import type { ClientPurchaseStatus } from "../db/schema";

export const STATUS_LABEL: Record<ClientPurchaseStatus, string> = {
  undecided: "Undecided",
  kept: "Kept",
  to_return: "To return",
  returned: "Returned",
};

/** The order statuses are offered in. */
export const STATUS_OPTIONS: ClientPurchaseStatus[] = ["undecided", "kept", "to_return", "returned"];

export const LIMITS = {
  clientLabel: 60,
  project: 120,
  cardLabel: 40,
  item: 120,
  store: 60,
  /** $100,000: more than any one product run, and far below where cents lose precision. */
  costCents: 10_000_000,
} as const;

/** "YYYY-MM-DD", a real calendar day. */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isCalendarDay(value: string): boolean {
  const match = DAY.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d && y >= 2000;
}

/** Whole days from `a` to `b` (both "YYYY-MM-DD"). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * True when the label holds more than four digits in a row, counting digits split by anything but letters
 * ("4111 1111 1111 1111", "4111/1111/1111/1111"), so a card number can't be stored as a label.
 */
export function hasLongDigitRun(label: string): boolean {
  const joined = label.normalize("NFKC").replace(/(\d)[^\p{L}\p{N}]+(?=\d)/gu, "$1");
  return /\d{5,}/.test(joined);
}

export const CARD_LABEL_HINT =
  "A name for the card, such as “Visa ··4821”. Up to four digits in a row, never the number.";

export const CardLabel = z
  .string()
  .trim()
  .min(1, "Name the card, such as “Visa ··4821”.")
  .max(LIMITS.cardLabel, `Keep the card name under ${LIMITS.cardLabel} characters.`)
  .refine((label) => !hasLongDigitRun(label), {
    message: "Use at most four digits in a row, such as “Visa ··4821”. Never the card number.",
  });

/**
 * Dollars as typed ("89.94", "$1,299", "12.5") to cents. Null when it isn't a plain amount of at most two decimals.
 * A comma counts only between thousands: "89,94" is refused, not read as $8,994.
 */
export function parseCostCents(input: string): number | null {
  const typed = input.trim().replace(/^\$/, "").trim();
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(typed) && !/^\.\d{1,2}$/.test(typed)) return null;
  const cleaned = typed.replace(/,/g, "");
  const [whole = "0", fraction = ""] = cleaned.split(".");
  const cents = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0") || "0");
  return Number.isSafeInteger(cents) ? cents : null;
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatCents(cents: number): string {
  return money.format(cents / 100);
}

/** Cents as the cost field shows them for editing: "89.94". */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-08" as "Dec 8", with the year when it isn't `today`'s year. */
export function formatDay(day: string, today: string): string {
  const match = DAY.exec(day);
  if (!match) return day;
  const [, y, m, d] = match;
  const short = `${MONTHS[Number(m) - 1]} ${Number(d)}`;
  return y === today.slice(0, 4) ? short : `${short}, ${y}`;
}

export interface InvoiceLine {
  item: string;
  store: string;
  boughtOn: string;
  costCents: number;
}

/** The text "Copy for invoice" puts on the clipboard: one line per kept item, then the total. */
export function invoiceText(clientName: string, lines: InvoiceLine[], today: string): string {
  const total = lines.reduce((sum, line) => sum + line.costCents, 0);
  return [
    `Product for ${clientName}`,
    ...lines.map((line) => {
      const where = [line.store, formatDay(line.boughtOn, today)].filter(Boolean).join(", ");
      return `${line.item} (${where}): ${formatCents(line.costCents)}`;
    }),
    `Total: ${formatCents(total)}`,
  ].join("\n");
}

export const ClientInput = z.object({
  label: z
    .string()
    .trim()
    .min(1, "Give the client a name or nickname.")
    .max(LIMITS.clientLabel, `Keep the name under ${LIMITS.clientLabel} characters.`),
  project: z.string().trim().max(LIMITS.project, `Keep the project line under ${LIMITS.project} characters.`),
});

const Day = (message: string) => z.string().refine(isCalendarDay, message);
const OptionalDay = (message: string) =>
  z
    .string()
    .transform((value) => value.trim())
    .refine((value) => value === "" || isCalendarDay(value), message)
    .transform((value) => (value === "" ? null : value));

export const PurchaseInput = z
  .object({
    item: z
      .string()
      .trim()
      .min(1, "Say what you bought.")
      .max(LIMITS.item, `Keep the item under ${LIMITS.item} characters.`),
    store: z.string().trim().max(LIMITS.store, `Keep the store under ${LIMITS.store} characters.`),
    cost: z
      .string()
      .transform((value) => parseCostCents(value))
      .refine((cents) => cents !== null, "Enter the cost in dollars, such as 89.94.")
      .refine((cents) => cents <= LIMITS.costCents, "That cost is too large. Enter one item or run at a time."),
    /** Empty for no card. */
    card: z
      .string()
      .trim()
      .transform((value) => value || null)
      .pipe(CardLabel.nullable()),
    boughtOn: Day("Enter the day you bought it."),
    status: z.enum(STATUS_OPTIONS as [ClientPurchaseStatus, ...ClientPurchaseStatus[]], {
      error: "Choose a status.",
    }),
    returnBy: OptionalDay("Enter the return-by day, or leave it empty."),
    returnedOn: OptionalDay("Enter the day it went back, or leave it empty."),
  })
  .transform((input) => ({
    ...input,
    // A return day only means something once it went back.
    returnedOn: input.status === "returned" ? input.returnedOn : null,
  }));

export type PurchaseFields = z.infer<typeof PurchaseInput>;

/** The first message for each field, keyed by the field's name. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    errors[key] ??= issue.message;
  }
  return errors;
}
