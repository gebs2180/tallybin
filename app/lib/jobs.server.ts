/**
 * Work the Cron Triggers do (workers/scheduled.ts), by schedule. The schedules are in wrangler.jsonc `triggers`, in
 * every environment. Add an app's own jobs here: give each a step name, report its failures with `reportFailure`
 * (source = the step) and add the step's label and hint to app/lib/alerts.server.ts.
 *
 * Locally, run one with http://localhost:5173/cdn-cgi/handler/scheduled?cron=0+8+*+*+* while `npm run dev` runs.
 */
import type { Database } from "../db/client.server";
import { sendDailySummary } from "./alerts.server";
import type { AppConfig } from "./config.server";
import { log } from "./log.server";
import { getAlertContext, getMailer } from "./mailer.server";
import { sendPaidNotices } from "./paid-notices.server";

/** 08:00 UTC: the daily operations summary to ADMIN_EMAILS, then the emails about paying (none without PAID_FROM). */
export const DAILY_CRON = "0 8 * * *";

export async function runScheduledJobs(
  app: { config: AppConfig; db: Database },
  cron: string,
  now: number,
): Promise<void> {
  if (cron === DAILY_CRON) {
    const alerts = getAlertContext(app);
    await sendDailySummary(alerts, now);
    await sendPaidNotices({ ...app, mailer: getMailer(app), alerts });
    return;
  }
  log.warn("cron.unknown_schedule", { cron });
}
