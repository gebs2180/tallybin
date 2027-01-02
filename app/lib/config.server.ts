/**
 * Validated runtime configuration.
 *
 * Every request goes through `loadConfig(env)` (see workers/handler.ts). A bad configuration makes the Worker refuse
 * to serve: it answers 500 and logs which setting is wrong. Error messages name settings, never their values.
 */
import { z } from "zod";

import { parseEasternDay } from "./eastern-time";
import { log } from "./log.server";
import { type MailBinding, SENDER_DOMAIN } from "./mail-binding";

export type AppEnvName = "local" | "preview" | "production";

/**
 * Who may create an account (ACCESS_MODE): "open", anyone (sign-up page and API); "invite", only with a valid invite
 * code from /admin (app/lib/invites.server.ts); "closed", nobody (sign-up answers 404). Existing accounts sign in
 * whatever the mode.
 */
export const ACCESS_MODES = ["closed", "invite", "open"] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  mode: "test" | "live";
}

export interface AppConfig {
  appEnv: AppEnvName;
  /** Origin the app is served from, without a trailing slash, e.g. "https://app.example.com". */
  appUrl: string;
  authSecret: string;
  emailFrom: string;
  /** Unset only in local development, where mail is logged to the console instead. */
  mail: MailBinding | undefined;
  /** Unset only in local development, where checkout is disabled until keys are added. */
  stripe: StripeConfig | undefined;
  /**
   * Switches. `waitlist` is the landing-page stack (WAITLIST_ENABLED, "true" by default): while it is on, a deploy
   * needs ADMIN_EMAILS and both Turnstile keys; while it is off, the home page refuses waitlist posts (the form, page
   * views and /admin's waitlist don't read it yet). `access` is who may sign up (ACCESS_MODE): "closed" while it is a
   * landing page, "invite" or "open" once the MVP is up. Checkout stays off unless CHECKOUT_ENABLED is "true".
   */
  features: { waitlist: boolean; access: AccessMode; checkout: boolean };
  /** Lowercase email addresses that may open /admin (ADMIN_EMAILS). Empty means nobody. */
  adminEmails: readonly string[];
  /** Unset with the waitlist off, or locally without keys: the waitlist then relies on its honeypot and rate limits. */
  turnstile: TurnstileConfig | undefined;
  /**
   * Lowercase addresses that get operations alerts and the daily summary (app/lib/alerts.server.ts): ADMIN_EMAILS,
   * read whatever the waitlist switch says. Empty means alerts are only logged.
   */
  alertEmails: readonly string[];
  /** Reply-To on every email the app sends, and the contact address in the page footer. Unset: neither. */
  supportEmail: string | undefined;
  /** A notice shown at the top of every page (MAINTENANCE_BANNER). Unset: no banner. */
  maintenanceBanner: string | undefined;
  /**
   * The free early-access notice on every page (EARLY_ACCESS_BANNER, "false" by default): accounts are free while the
   * app is tried out on preview, before any launch.
   */
  earlyAccessBanner: boolean;
  /** The Stripe payment link of the founding-year offer. Undefined: the offer is off, for everyone. */
  foundingOfferUrl: string | undefined;
  /**
   * The founding-year offer is closing (FOUNDING_OFFER_CLOSING, "false" by default): accounts already shown it keep
   * the rest of their 14 days, and it appears to nobody else.
   */
  foundingOfferClosing: boolean;
  /**
   * The day the app becomes a paid app (PAID_FROM, "YYYY-MM-DD", read as midnight Eastern). Undefined: no day is set,
   * so no year runs, nobody is limited and no notice goes out (app/lib/paid-year.server.ts).
   */
  paidFrom: Date | undefined;
  /** Why PAID_FROM was ignored. Either way the app runs, and the rules stay off. */
  paidFromProblem: "missing" | "malformed" | undefined;
  /** Sends today (UTC) at which the alert addresses get one warning email a day (EMAIL_DAILY_ALERT_AT). */
  emailDailyAlertAt: number;
}

export interface TurnstileConfig {
  siteKey: string;
  secretKey: string;
}

export class ConfigError extends Error {
  override name = "ConfigError";
  constructor(readonly problems: string[]) {
    super(`Invalid configuration: ${problems.join("; ")}`);
  }
}

const LIVE_KEY_PREFIXES = ["sk_live_", "rk_live_"] as const;
const STRIPE_KEY_PATTERN = /^(sk|rk)_(test|live)_[A-Za-z0-9]+$/;
const PLACEHOLDER = /REPLACE_ME|REPLACE_WITH/;

/** Treats "" (an empty line in .dev.vars) the same as a missing value. */
const optionalString = z
  .string()
  .optional()
  .transform((value) => (value === undefined || value.trim() === "" ? undefined : value.trim()));

const envSchema = z.object({
  APP_ENV: z.enum(["local", "preview", "production"]),
  APP_URL: z.string(),
  EMAIL_FROM: z.string().min(3),
  STRIPE_ALLOW_LIVE_KEYS: z.enum(["true", "false"]).default("false"),
  BETTER_AUTH_SECRET: optionalString,
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  WAITLIST_ENABLED: z.enum(["true", "false"]).default("true"),
  ACCESS_MODE: z.enum(ACCESS_MODES).default("closed"),
  /** Replaced by ACCESS_MODE: refused, so an old wrangler.jsonc can't leave two switches that disagree. */
  PUBLIC_SIGNUP: z
    .undefined({ error: 'PUBLIC_SIGNUP was replaced by ACCESS_MODE ("open", "invite" or "closed"): remove it' })
    .optional(),
  // Anything but "true" is off.
  CHECKOUT_ENABLED: z.enum(["true", "false"]).default("false"),
  EARLY_ACCESS_BANNER: z.enum(["true", "false"]).default("false"),
  ADMIN_EMAILS: optionalString,
  TURNSTILE_SITE_KEY: optionalString,
  TURNSTILE_SECRET_KEY: optionalString,
  SUPPORT_EMAIL: optionalString,
  FOUNDING_OFFER_URL: optionalString,
  FOUNDING_OFFER_CLOSING: z.enum(["true", "false"]).default("false"),
  MAINTENANCE_BANNER: optionalString,
  EMAIL_DAILY_ALERT_AT: z
    .string()
    .regex(/^[1-9][0-9]{0,6}$/, "must be a whole number from 1")
    .default("40"),
});

/** The mail Worker's own rule for a sender: nothing in the name that could start another address. */
const SENDER_PATTERN =
  /^(?:[^\p{Cc}<>@,;:"\\]*<[^\s<>@,;:"\\]+@([^\s<>@,;:"\\]+)>|[^\s<>@,;:"\\]+@([^\s<>@,;:"\\]+))$/u;

function isSender(from: string): boolean {
  const match = SENDER_PATTERN.exec(from);
  return (match?.[1] ?? match?.[2])?.toLowerCase() === SENDER_DOMAIN;
}

/** Longer notices don't fit the banner; keep it to a sentence or two. */
export const MAINTENANCE_BANNER_MAX = 300;
const EMAIL_PATTERN = /^[^\s@<>",]+@[^\s@<>",]+\.[^\s@<>",]+$/;

/** Comma-separated addresses, lowercased; problems name the setting, never its value. */
function parseEmailList(raw: string | undefined, name: string, problems: string[]): string[] {
  const emails = (raw ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  if (emails.some((email) => !/^[^\s@]+@[^\s@]+$/.test(email))) {
    problems.push(`${name} must be a comma-separated list of email addresses`);
    return [];
  }
  return emails;
}

export function isLiveStripeKey(key: string): boolean {
  return LIVE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * The live-key guard. A live Stripe key is refused unless this is production AND STRIPE_ALLOW_LIVE_KEYS is "true".
 * Returns the problems found (empty when the key is allowed).
 */
export function checkStripeKeyPolicy(input: {
  appEnv: AppEnvName;
  secretKey: string;
  allowLiveKeys: boolean;
}): string[] {
  const problems: string[] = [];
  if (input.allowLiveKeys && input.appEnv !== "production") {
    problems.push(`STRIPE_ALLOW_LIVE_KEYS may only be "true" in production (APP_ENV is ${input.appEnv})`);
  }
  if (isLiveStripeKey(input.secretKey) && !(input.allowLiveKeys && input.appEnv === "production")) {
    problems.push(
      'STRIPE_SECRET_KEY is a live key (sk_live_/rk_live_). Live keys are refused unless APP_ENV is "production" and STRIPE_ALLOW_LIVE_KEYS is "true"',
    );
  }
  return problems;
}

function parseAppUrl(raw: string, appEnv: AppEnvName, problems: string[]): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    problems.push("APP_URL is not a valid URL");
    return raw;
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    problems.push("APP_URL must be an origin with no path, e.g. https://app.example.com");
  }
  if (appEnv === "local") {
    if (!isLocalHostname(url.hostname)) problems.push("APP_URL must point at localhost when APP_ENV is local");
  } else if (url.protocol !== "https:") {
    problems.push(`APP_URL must use https when APP_ENV is ${appEnv}`);
  }
  if (PLACEHOLDER.test(raw)) problems.push("APP_URL still contains a REPLACE_ME placeholder");
  return url.origin;
}

export function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname.endsWith(".localhost")
  );
}

/**
 * PAID_FROM, read outside the schema: a wrong value turns the paid rules off, and must never stop the app from
 * starting. "" is off on purpose. A year before 2027 is a typo: the app didn't exist.
 */
function parsePaidFrom(raw: unknown): Pick<AppConfig, "paidFrom" | "paidFromProblem"> {
  if (raw === undefined) return { paidFrom: undefined, paidFromProblem: "missing" };
  if (raw === "") return { paidFrom: undefined, paidFromProblem: undefined };
  const day = typeof raw === "string" ? parseEasternDay(raw) : undefined;
  if (!day || day.getTime() < Date.UTC(2027, 0, 1)) return { paidFrom: undefined, paidFromProblem: "malformed" };
  return { paidFrom: day, paidFromProblem: undefined };
}

/** Validates the Worker's env. Throws ConfigError listing every problem. Pure: no I/O, no logging. */
export function parseConfig(env: Record<string, unknown>): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`));
  }
  const vars = parsed.data;
  const appEnv = vars.APP_ENV;
  const deployed = appEnv !== "local";
  const problems: string[] = [];

  const appUrl = parseAppUrl(vars.APP_URL, appEnv, problems);

  if (!vars.BETTER_AUTH_SECRET) {
    problems.push("BETTER_AUTH_SECRET is missing (local: add it to .dev.vars; deployed: wrangler secret put)");
  } else if (vars.BETTER_AUTH_SECRET.length < 32) {
    problems.push("BETTER_AUTH_SECRET must be at least 32 characters");
  }

  if (deployed && PLACEHOLDER.test(vars.EMAIL_FROM)) {
    problems.push("EMAIL_FROM still contains a REPLACE_ME placeholder");
  } else if (deployed && !isSender(vars.EMAIL_FROM)) {
    // Checked here because nothing else would tell: an alert about refused mail has the same sender.
    problems.push(
      `EMAIL_FROM must be "Name <address@${SENDER_DOMAIN}>", with no , ; : @ or quotes in the name: the mail Worker refuses others`,
    );
  }
  // Only its presence: a binding is a stub that answers to any property name.
  const mail = (env.MAIL ?? undefined) as MailBinding | undefined;
  if (deployed && !mail) {
    problems.push(
      `The MAIL binding is missing: add the autoshed-mail entry under "services" in env.${appEnv} of wrangler.jsonc`,
    );
  }

  let stripe: StripeConfig | undefined;
  const secretKey = vars.STRIPE_SECRET_KEY;
  const webhookSecret = vars.STRIPE_WEBHOOK_SECRET;
  if (secretKey || webhookSecret || deployed) {
    if (!secretKey) {
      problems.push("STRIPE_SECRET_KEY is missing");
    } else if (!STRIPE_KEY_PATTERN.test(secretKey)) {
      problems.push("STRIPE_SECRET_KEY must be a Stripe secret or restricted key (sk_test_/rk_test_...)");
    }
    if (!webhookSecret) {
      problems.push("STRIPE_WEBHOOK_SECRET is missing");
    } else if (!webhookSecret.startsWith("whsec_")) {
      problems.push("STRIPE_WEBHOOK_SECRET must start with whsec_");
    }
    if (secretKey && webhookSecret) {
      stripe = { secretKey, webhookSecret, mode: isLiveStripeKey(secretKey) ? "live" : "test" };
    }
  }
  problems.push(
    ...checkStripeKeyPolicy({
      appEnv,
      secretKey: secretKey ?? "",
      allowLiveKeys: vars.STRIPE_ALLOW_LIVE_KEYS === "true",
    }),
  );

  const features = {
    waitlist: vars.WAITLIST_ENABLED === "true",
    access: vars.ACCESS_MODE,
    checkout: vars.CHECKOUT_ENABLED === "true",
  };
  const owner = parseOwnerSettings(vars, features, deployed, problems);

  if (vars.SUPPORT_EMAIL && !EMAIL_PATTERN.test(vars.SUPPORT_EMAIL)) {
    problems.push("SUPPORT_EMAIL must be one email address, e.g. support@example.com");
  }

  if (vars.FOUNDING_OFFER_URL && !/^https:\/\/buy\.stripe\.com\/\S+$/.test(vars.FOUNDING_OFFER_URL)) {
    problems.push(
      "FOUNDING_OFFER_URL must be a payment link starting with https://buy.stripe.com/, or empty (no offer)",
    );
  }

  if (problems.length > 0) throw new ConfigError(problems);

  return {
    appEnv,
    appUrl,
    authSecret: vars.BETTER_AUTH_SECRET as string,
    emailFrom: vars.EMAIL_FROM,
    mail,
    stripe,
    features,
    adminEmails: owner.adminEmails,
    turnstile: owner.turnstile,
    // The same people: whoever runs /admin gets the alerts.
    alertEmails: owner.adminEmails,
    supportEmail: vars.SUPPORT_EMAIL?.toLowerCase(),
    foundingOfferUrl: vars.FOUNDING_OFFER_URL,
    foundingOfferClosing: vars.FOUNDING_OFFER_CLOSING === "true",
    ...parsePaidFrom(env.PAID_FROM),
    earlyAccessBanner: vars.EARLY_ACCESS_BANNER === "true",
    // Cut, never refused: a banner set during an incident must not take every page down with a config error.
    maintenanceBanner:
      vars.MAINTENANCE_BANNER && vars.MAINTENANCE_BANNER.length > MAINTENANCE_BANNER_MAX
        ? `${vars.MAINTENANCE_BANNER.slice(0, MAINTENANCE_BANNER_MAX - 1)}…`
        : vars.MAINTENANCE_BANNER,
    emailDailyAlertAt: Number(vars.EMAIL_DAILY_ALERT_AT),
  };
}

/**
 * The owner's settings. ADMIN_EMAILS (who may open /admin and gets alerts) is read always; deployed, it is required
 * while the waitlist is on or sign-up is by invite, since the owner then has work to do in /admin. The Turnstile keys
 * are read only while the waitlist is on, and are required deployed. Locally all may stay empty.
 */
function parseOwnerSettings(
  vars: z.infer<typeof envSchema>,
  features: AppConfig["features"],
  deployed: boolean,
  problems: string[],
): { adminEmails: string[]; turnstile: TurnstileConfig | undefined } {
  const before = problems.length;
  const adminEmails = parseEmailList(vars.ADMIN_EMAILS, "ADMIN_EMAILS", problems);
  const ownerNeeded = features.waitlist || features.access === "invite";
  if (problems.length === before && deployed && ownerNeeded && adminEmails.length === 0) {
    problems.push(
      'ADMIN_EMAILS is required while WAITLIST_ENABLED is "true" or ACCESS_MODE is "invite" (the owner signs in to /admin)',
    );
  }
  if (!features.waitlist) return { adminEmails, turnstile: undefined };

  const { TURNSTILE_SITE_KEY: siteKey, TURNSTILE_SECRET_KEY: secretKey } = vars;
  if (Boolean(siteKey) !== Boolean(secretKey)) {
    problems.push("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY must be set together, or both left empty");
  } else if (deployed && !siteKey) {
    problems.push(
      'TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are required while WAITLIST_ENABLED is "true" (or set WAITLIST_ENABLED to "false")',
    );
  }

  return { adminEmails, turnstile: siteKey && secretKey ? { siteKey, secretKey } : undefined };
}

const cache = new WeakMap<object, AppConfig>();

/** parseConfig, memoized per env object (Workers reuse the same env object for every request in an isolate). */
export function loadConfig(env: object): AppConfig {
  const cached = cache.get(env);
  if (cached) return cached;
  const config = parseConfig(env as Record<string, unknown>);
  cache.set(env, config);
  // Once per isolate. The value stays out of the logs, like every setting's.
  if (config.paidFromProblem) log.warn("config.paid_from_ignored", { problem: config.paidFromProblem });
  return config;
}
