/**
 * The SQL behind scripts/grant-purchase.ts, and what the database's answer means. No Node imports, so a test can run
 * it against a real D1. The messages never repeat what was typed.
 */
import { FOUNDING_YEAR } from "../../app/lib/products.ts";

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
const normalEmail = (email: string) => email.trim().toLowerCase();

/** Throws unless the value is a Stripe payment id. */
export function checkPaymentId(value: string): string {
  if (!/^pi_[A-Za-z0-9]+$/.test(value)) {
    throw new Error("That isn't a Stripe payment id. It starts with pi_ and has only letters and digits after that.");
  }
  return value;
}

/**
 * One statement, so its checks and its insert can't be split: nothing is written for an unknown address, a payment
 * already recorded (whoever has it, whatever its status) or a payment Stripe reported refunded or disputed.
 */
export function buildGrantSql(input: { email: string; paymentId: string; now: number }): string {
  const id = quote(checkPaymentId(input.paymentId));
  const { now } = input;
  return (
    `INSERT INTO purchase (id, user_id, product_id, amount_total, currency, status, payment_intent_id, created_at, updated_at) ` +
    `SELECT ${id}, user.id, ${quote(FOUNDING_YEAR.id)}, ${FOUNDING_YEAR.unitAmount}, ${quote(FOUNDING_YEAR.currency)}, 'paid', ${id}, ${now}, ${now} ` +
    `FROM user WHERE user.email = ${quote(normalEmail(input.email))} ` +
    `AND NOT EXISTS (SELECT 1 FROM purchase WHERE id = ${id} OR payment_intent_id = ${id}) ` +
    `AND NOT EXISTS (SELECT 1 FROM payment_revocation WHERE payment_intent_id = ${id});\n`
  );
}

/** Only a paid founding year changes: a lost dispute is already final. */
export function buildRevokeSql(input: { paymentId: string; now: number }): string {
  const id = quote(checkPaymentId(input.paymentId));
  return `UPDATE purchase SET status = 'refunded', updated_at = ${input.now} WHERE id = ${id} AND product_id = ${quote(FOUNDING_YEAR.id)} AND status = 'paid';\n`;
}

/**
 * Moves a payment recorded on the wrong account (`from`) to the right one (`to`). One statement: nothing changes unless
 * that payment is a paid founding year on `from` and `to` has an account. A refunded or disputed one stays put.
 */
export function buildMoveSql(input: { from: string; to: string; paymentId: string; now: number }): string {
  const id = quote(checkPaymentId(input.paymentId));
  const [from, to] = [normalEmail(input.from), normalEmail(input.to)];
  if (from === to) throw new Error("Those are the same address: nothing to move.");
  const account = (email: string) => `(SELECT id FROM user WHERE email = ${quote(email)})`;
  return (
    `UPDATE purchase SET user_id = ${account(to)}, updated_at = ${input.now} ` +
    `WHERE id = ${id} AND payment_intent_id = ${id} AND product_id = ${quote(FOUNDING_YEAR.id)} AND status = 'paid' ` +
    `AND user_id = ${account(from)} AND EXISTS ${account(to)};\n`
  );
}

/**
 * Every recorded payment and every payment Stripe reported refunded or disputed. It goes on Wrangler's command line,
 * so it names no account or payment: the script looks for its own among the answers.
 */
export const READ_BACK_SQL =
  "SELECT 'purchase' AS kind, purchase.id AS id, purchase.payment_intent_id AS payment, purchase.product_id AS product, purchase.status AS status, user.email AS email, purchase.updated_at AS updatedAt " +
  "FROM purchase LEFT JOIN user ON user.id = purchase.user_id WHERE purchase.payment_intent_id IS NOT NULL " +
  "UNION ALL SELECT 'revocation', NULL, payment_intent_id, NULL, status, NULL, NULL FROM payment_revocation";

export interface ReadBackRow {
  kind: "purchase" | "revocation";
  id: string | null;
  payment: string;
  product: string | null;
  status: string;
  email: string | null;
  updatedAt?: number | null;
}

export interface Outcome {
  ok: boolean;
  result: string;
  message: string;
}

const refusal = (result: string, message: string): Outcome => ({ ok: false, result, message });
const statusWords = (status: string) => (status === "charged_back" ? "lost to a dispute" : status);

/** A warning to add when the account has more than one paid founding year, or "". */
function twiceWarning(rows: readonly ReadBackRow[], email: string): string {
  const paid = rows.filter((r) => r.product === FOUNDING_YEAR.id && r.email === email && r.status === "paid").length;
  return paid > 1 ? ` This account now has ${paid} paid founding years: check whether one is a mistake.` : "";
}

const recordedPayment = (rows: readonly ReadBackRow[], paymentId: string) =>
  rows.find((row) => row.kind === "purchase" && row.payment === paymentId);

export function grantOutcome(rows: readonly ReadBackRow[], input: { email: string; paymentId: string }): Outcome {
  const email = normalEmail(input.email);
  const row = recordedPayment(rows, input.paymentId);
  if (row) {
    if (row.product !== FOUNDING_YEAR.id || row.email !== email) {
      return refusal(
        "other-purchase",
        "Nothing changed: that payment is already recorded for another account or product.",
      );
    }
    if (row.status !== "paid") {
      return refusal(
        "stays-revoked",
        `Nothing changed: that payment is already recorded as ${statusWords(row.status)}, and stays that way.`,
      );
    }
    return {
      ok: true,
      result: "recorded",
      message: `Recorded: this account has a paid founding year.${twiceWarning(rows, email)}`,
    };
  }
  const revocation = rows.find((r) => r.kind === "revocation" && r.payment === input.paymentId);
  if (revocation) {
    return refusal(
      "payment-revoked",
      `Nothing recorded: Stripe reported that payment as ${statusWords(revocation.status)}.`,
    );
  }
  return refusal(
    "no-account",
    "Nothing recorded: no account has that email address (or Wrangler's question was answered with no).",
  );
}

export function moveOutcome(
  rows: readonly ReadBackRow[],
  input: { from: string; to: string; paymentId: string; now: number },
): Outcome {
  const [from, to] = [normalEmail(input.from), normalEmail(input.to)];
  const row = recordedPayment(rows, input.paymentId);
  if (!row) return refusal("not-found", "Nothing changed: no founding year is recorded for that payment.");
  if (row.product !== FOUNDING_YEAR.id || row.id !== input.paymentId) {
    return refusal("other-purchase", "Nothing changed: that payment is recorded for another product.");
  }
  if (row.status !== "paid") {
    return refusal(
      "stays-revoked",
      `Nothing changed: that payment is recorded as ${statusWords(row.status)}, and can't be moved.`,
    );
  }
  if (row.email === to) {
    // Not stamped by this run: an earlier one moved it, or the two addresses were swapped. Only the owner can tell.
    if (row.updatedAt !== input.now) {
      return refusal(
        "already-there",
        "Nothing changed: that payment was already on the account you gave as the right one. If that is the wrong account, run this again with the two addresses the other way round.",
      );
    }
    const left = rows.some((r) => r.product === FOUNDING_YEAR.id && r.email === from && r.status === "paid")
      ? " The wrong account still has another paid founding year: check whether it is a mistake too."
      : "";
    return {
      ok: true,
      result: "moved",
      message: `Done: that payment is recorded on the right account, and only there.${twiceWarning(rows, to)}${left}`,
    };
  }
  if (row.email === from) {
    return refusal(
      "not-moved",
      "Nothing changed: the payment is still on the wrong account. No account has the right email address (or Wrangler's question was answered with no).",
    );
  }
  return refusal(
    "not-on-wrong-account",
    "Nothing changed: that payment isn't recorded on the account you gave as the wrong one.",
  );
}

export function revokeOutcome(rows: readonly ReadBackRow[], input: { paymentId: string }): Outcome {
  const row = recordedPayment(rows, input.paymentId);
  if (!row) {
    // The app can't tell whose payment it was, so it goes on offering that buyer the year.
    const revocation = rows.find((r) => r.kind === "revocation" && r.payment === input.paymentId);
    if (revocation) {
      return refusal(
        "not-found",
        `Nothing changed: no founding year is recorded for that payment, and Stripe already reported it as ${statusWords(revocation.status)}, so it can't be recorded. If that account still sees the offer, it will until the offer ends.`,
      );
    }
    return refusal(
      "not-found",
      "Nothing changed: no founding year is recorded for that payment. If it was refunded before it was recorded, record it first, then run this again: that ends the offer for that account.",
    );
  }
  if (row.product !== FOUNDING_YEAR.id || row.id !== input.paymentId) {
    return refusal("other-purchase", "Nothing changed: that payment is recorded for another product.");
  }
  if (row.status === "paid") {
    return refusal("still-paid", "Nothing changed: the founding year is still paid. Was Wrangler's question declined?");
  }
  return {
    ok: true,
    result: "revoked",
    message: `Revoked: that founding year is recorded as ${statusWords(row.status)}.`,
  };
}
