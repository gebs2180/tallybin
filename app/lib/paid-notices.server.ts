/**
 * The two emails about paying that the terms promise, sent by the daily job (jobs.server.ts) once PAID_FROM is set:
 * - to every account, that the app becomes a paid app, at least 30 days before that applies to them;
 * - to each founding member, a month before their year ends, with the price to renew.
 * A member whose payment is refunded after the first email gets it again in the words for everyone else.
 *
 * Each goes out at most once per account. The `billing_notice` row is claimed before the send and marked sent after
 * it. A send that surely failed gives the claim back, for the next run. One that may have gone out keeps it: that
 * email isn't sent again, its account isn't limited, and the owner hears about it every day until they settle it
 * (docs/deploy.md, 7c).
 */
import { and, count, eq, isNull, lt } from "drizzle-orm";

import type { Database } from "../db/client.server";
import { billingNotice, purchase, user } from "../db/schema";
import { type AlertContext, reportFailure } from "./alerts.server";
import type { AppConfig } from "./config.server";
import { easternWords } from "./eastern-time";
import { EmailSendError, type EmailMessage, type Mailer } from "./email.server";
import { type EmailContent, layout } from "./emails";
import { log } from "./log.server";
import { reportError } from "./observability.server";
import {
  GIVES_A_YEAR,
  MEMBER_NOTICE,
  NOTICE_MS,
  PAID_FROM_NOTICE,
  type PaidYear,
  paidYears,
  renewalNotice,
} from "./paid-year.server";
import { FOUNDING_YEAR } from "./products";
import { site } from "./site";

const DAY_MS = 24 * 60 * 60 * 1000;
/** 15 days more than promised, so many accounts or a week of failed runs still leave everyone their 30. */
const NOTICE_OPENS_MS = 45 * DAY_MS;
/** A month, and a day to spare for a late run. */
const RENEWAL_OPENS_MS = 32 * DAY_MS;
/** The mail Worker sends 50 a day for this app in all: the rest is for confirmations, password resets and alerts. */
export const SENDS_PER_RUN = 20;
const FAILURES_PER_RUN = 3;
/** A claim older than this isn't a run still going. */
const CLAIM_MS = 60 * 60 * 1000;

/** What a year costs someone who isn't a founding member, as the founding offer says. */
const YEAR_PRICE = "$120";
const RENEWAL_PRICE = `$${FOUNDING_YEAR.unitAmount / 100}`;
const WITHOUT_A_YEAR =
  "you can still sign in, see everything you've added, download it and delete your account, but not add or change anything";

export interface NoticeContext {
  db: Database;
  config: AppConfig;
  mailer: Mailer;
  alerts: AlertContext;
}
type Due = { userId: string; kind: string };

/** One daily run. Never throws: a failure is reported and the next run carries on. */
export async function sendPaidNotices(app: NoticeContext): Promise<void> {
  const { paidFrom, paidFromProblem } = app.config;
  const report = (key: string, error: unknown = new Error(key)) =>
    reportFailure(app.alerts, { source: "billing_notice", key, error });
  if (paidFromProblem) await report(`PAID_FROM ${paidFromProblem}`);
  if (!paidFrom) return;
  try {
    const unsettled = await countUnsettled(app.db);
    if (unsettled > 0) await report(`${unsettled} ${unsettled === 1 ? "email" : "emails"} may not have gone out`);

    let [sent, failed] = [0, 0];
    for (const due of await findDue(app.db, paidFrom)) {
      if (sent >= SENDS_PER_RUN || failed >= FAILURES_PER_RUN) break;
      try {
        const result = await sendOnce(app, paidFrom, due);
        if (result === "stop") break;
        if (result === "sent") sent++;
        if (result === "failed") failed++;
      } catch (error) {
        failed++;
        reportError(error, { during: "billing_notice.send" });
        await report("one account", error);
      }
    }
    log.info("billing_notice.run", { sent, failed });
  } catch (error) {
    reportError(error, { during: "billing_notice.run" });
    await report("the whole run", error);
  }
}

/** Emails claimed by an earlier run and never marked sent: nobody knows whether they went out. */
async function countUnsettled(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(billingNotice)
    .where(and(isNull(billingNotice.sentAt), lt(billingNotice.claimedAt, new Date(Date.now() - CLAIM_MS))));
  return row?.n ?? 0;
}

/**
 * Who to email now: renewals, then the notice, then what failed before in random order, so a few addresses that
 * always fail can't keep the others waiting.
 */
async function findDue(db: Database, paidFrom: Date): Promise<Due[]> {
  const now = Date.now();
  if (now < paidFrom.getTime() - NOTICE_OPENS_MS) return [];

  const users = await db.select({ id: user.id }).from(user).where(eq(user.emailVerified, true));
  const payments = await db.select().from(purchase).where(GIVES_A_YEAR);
  const notices = new Map((await db.select().from(billingNotice)).map((row) => [`${row.userId} ${row.kind}`, row]));
  const rowOf = ({ userId, kind }: Due) => notices.get(`${userId} ${kind}`);
  const open = (due: Due) => !rowOf(due)?.sentAt && !rowOf(due)?.claimedAt;
  const due = users.flatMap(({ id: userId }): Due[] => {
    const own = payments.filter((payment) => payment.userId === userId);
    const last = paidYears(paidFrom, own).at(-1);
    const notice = { userId, kind: PAID_FROM_NOTICE };
    if (!last) return [notice].filter(open);
    const member = { userId, kind: MEMBER_NOTICE };
    return [
      ...(renewalDue(last, now) ? [{ userId, kind: renewalNotice(last.purchaseId) }].filter(open) : []),
      // Someone who paid after their notice needs no second one. After the year, the renewal email says it all.
      ...(last.end.getTime() > now && open(notice) ? [member].filter(open) : []),
    ];
  });
  const rank = (one: Due) => (rowOf(one) ? 2 : one.kind === MEMBER_NOTICE || one.kind === PAID_FROM_NOTICE ? 1 : 0);
  return due
    .map((one) => ({ one, at: rank(one) + Math.random() }))
    .sort((x, y) => x.at - y.at)
    .map(({ one }) => one);
}

const renewalDue = (year: PaidYear, now: number) => now >= year.end.getTime() - RENEWAL_OPENS_MS;

/**
 * Sends one email, unless the account or its payment changed since the list was made, or another run has it. "stop":
 * the next account would fail the same way.
 */
async function sendOnce(
  app: NoticeContext,
  paidFrom: Date,
  { userId, kind }: Due,
): Promise<"sent" | "failed" | "skipped" | "stop"> {
  const { db } = app;
  const to = await db
    .select({ email: user.email })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.emailVerified, true)))
    .get();
  const payments = await db
    .select({ id: purchase.id, createdAt: purchase.createdAt })
    .from(purchase)
    .where(and(GIVES_A_YEAR, eq(purchase.userId, userId)));
  const years = paidYears(paidFrom, payments);
  const last = years.at(-1);
  const now = Date.now();
  if (!to) return "skipped";
  const content = { paidFrom, now, url: `${app.config.appUrl}/account`, canReply: Boolean(app.config.supportEmail) };
  let email: EmailContent;
  let promisedUntil: Date;
  if (kind === PAID_FROM_NOTICE || kind === MEMBER_NOTICE) {
    // Paid or refunded since the list was made: the next run sends the other words.
    if (kind !== (last ? MEMBER_NOTICE : PAID_FROM_NOTICE)) return "skipped";
    // The renewal email says what there is to say.
    if (last && last.end.getTime() <= now) return "skipped";
    promisedUntil = new Date(Math.max(paidFrom.getTime(), now + NOTICE_MS));
    email = paidFromEmail({
      ...content,
      until: promisedUntil,
      years: years.filter((year) => year.end.getTime() > now),
    });
  } else {
    if (!last || renewalNotice(last.purchaseId) !== kind || !renewalDue(last, now)) return "skipped";
    promisedUntil = new Date(Math.max(last.end.getTime(), now + NOTICE_MS));
    email = renewalEmail({ ...content, until: promisedUntil, end: last.end });
  }

  const claim = { claimedAt: new Date(now), promisedUntil };
  const [claimed] = await db
    .insert(billingNotice)
    .values({ userId, kind, ...claim })
    .onConflictDoUpdate({
      target: [billingNotice.userId, billingNotice.kind],
      set: claim,
      setWhere: and(isNull(billingNotice.claimedAt), isNull(billingNotice.sentAt)),
    })
    .returning({ id: billingNotice.id });
  if (!claimed) return "skipped";

  const mark = (set: Partial<typeof billingNotice.$inferInsert>) =>
    db.update(billingNotice).set(set).where(eq(billingNotice.id, claimed.id));
  // A new key for each claim: a claim is only given back when nothing went out.
  const message = { to: to.email, ...email, idempotencyKey: `billing-notice-${claimed.id}-${now}` };
  const outcome = await send(app.mailer, message);
  if (outcome === "sent") {
    await mark({ sentAt: new Date() });
    return "sent";
  }
  if (outcome === "unknown") return "stop";
  await mark({ claimedAt: null });
  return outcome;
}

/** The mailer already reports every failure. This only sorts them: did it go out, and would the next one fail too? */
async function send(mailer: Mailer, message: EmailMessage): Promise<"sent" | "failed" | "stop" | "unknown"> {
  for (let attempt = 1; ; attempt++) {
    try {
      await mailer.send(message);
      return "sent";
    } catch (error) {
      // The first try may have gone out, and no later answer says that it didn't.
      if (attempt === 2) return "unknown";
      const code = error instanceof EmailSendError ? error.code : undefined;
      // Resend's own errors (5xx, or 409 for a try still running) don't say whether it took the email.
      const unsure = error instanceof EmailSendError && (error.status >= 500 || error.status === 409);
      if (code === "bad_message" || (code === "rejected" && !unsure)) return "failed";
      if (code && !["rejected", "no_answer", "unreachable"].includes(code)) return "stop";
      // It may have gone out. The mail Worker skips a second one with the same key, so asking again is safe now.
    }
  }
}

interface NoticeWords {
  paidFrom: Date;
  now: number;
  /** When the account's free time or year ends, or 30 days from now if that is later. */
  until: Date;
  url: string;
  /** Whether replies reach someone (SUPPORT_EMAIL is set). */
  canReply: boolean;
}

function compose(subject: string, intro: string, reply: string, { url, canReply }: NoticeWords): EmailContent {
  const outro = `${canReply ? `${reply} ` : ""}You're getting this because you have a ${site.name} account.`;
  return {
    subject,
    text: `${intro}\n\nOpen your account page: ${url}\n\n${outro}\n`,
    html: layout({ heading: subject, intro, action: "Open your account page", url, outro }),
  };
}

export function paidFromEmail(words: NoticeWords & { years: PaidYear[] }): EmailContent {
  const { paidFrom, now, until, years } = words;
  const subject = `${site.name} ${now < paidFrom.getTime() ? "becomes" : "became"} a paid app on ${easternWords(paidFrom)}`;
  const [first, last] = [years[0], years.at(-1)];
  if (first && last) {
    return compose(
      subject,
      `${subject}. You're a founding member, so there is nothing to pay: what you paid for runs from ${easternWords(first.start)} to ${easternWords(last.end)}. It doesn't renew by itself, and we'll email you a month before it ends.`,
      "A question? Reply to this email.",
      words,
    );
  }
  return compose(
    subject,
    `${subject}. It stays free for you until ${easternWords(until)}. After that, a year costs ${YEAR_PRICE}. Without one, ${WITHOUT_A_YEAR}. Nothing is charged by itself.`,
    "Want a year, or have a question? Reply to this email.",
    words,
  );
}

export function renewalEmail(words: NoticeWords & { end: Date }): EmailContent {
  const over = words.now >= words.end.getTime();
  const subject = `Your ${site.name} year ${over ? "ended" : "ends"} on ${easternWords(words.end)}`;
  return compose(
    subject,
    `${subject}. As a founding member you can renew for another 12 months at the same ${RENEWAL_PRICE}. It doesn't renew by itself, and nothing is charged unless you pay again. Without renewing, you can go on as now until ${easternWords(words.until)}. After that, ${WITHOUT_A_YEAR}.`,
    "Want to renew, or have a question? Reply to this email.",
    words,
  );
}
