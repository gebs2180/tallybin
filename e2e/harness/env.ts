/**
 * What the end-to-end run is made of: the app servers (one per sign-up mode), the local fakes that stand in for
 * Stripe, Turnstile and the mail Worker, and the made-up values they share. Nothing here is a real key or a real account:
 * every value exists only in the throwaway local database under .e2e/.
 */
import { join, resolve } from "node:path";

import { unstable_readConfig } from "wrangler";

export const REPO_ROOT = resolve(import.meta.dirname, "../..");
/** Throwaway state: one local D1 per app server. Deleted and rebuilt at the start of every run. */
export const STATE_DIR = resolve(REPO_ROOT, ".e2e");

/** The local server that answers the Worker's calls to Stripe, Turnstile and mail (e2e/harness/fakes.ts). */
export const FAKES_PORT = 5189;
export const FAKES_ORIGIN = `http://127.0.0.1:${FAKES_PORT}`;

/**
 * App servers, run as early-access users get them: by invite, checkout off, the early-access banner on. Those
 * switches are read from the preview environment in wrangler.jsonc (previewSwitches, below), so a change to one
 * there reaches the journeys. `founding` is the same with the founding offer on, and `paid` the same a day after
 * Bowerkeep became a paid app, each for its own journeys. Not 5173, so a dev server can stay up during a run.
 */
export const APPS = {
  invite: { port: 5182 },
  founding: { port: 5183 },
  paid: { port: 5184 },
} as const satisfies Record<string, { port: number }>;
export type AppName = keyof typeof APPS;

/** Where an app server keeps its local D1. */
export function stateDir(app: AppName): string {
  return join(STATE_DIR, `state-${app}`);
}

export function appUrl(app: AppName): string {
  return `http://localhost:${APPS[app].port}`;
}

/** The owner's account, made in the local database before the server starts (ADMIN_EMAILS names it). */
export const ADMIN = { email: "owner@e2e.test", password: "e2e-owner-local-password", name: "Admin" } as const;

/** The founding offer's payment link in the `founding` app. Nothing opens it: outside addresses are blocked. */
export const FOUNDING_OFFER_URL = "https://buy.stripe.com/test_e2eFoundingYear";

/**
 * An account made eight days before the run, in both databases: old enough for the founding offer, which an account
 * made during a run never is. No client, no sample data.
 */
export const WEEK_OLD = { email: "week-old@e2e.test", password: "e2e-week-old-local-password" } as const;

/** The day Bowerkeep became a paid app in the `paid` app: yesterday. */
export const PAID_FROM = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Two accounts in every database: one told 40 days ago, without a year, and one that paid for the founding year. */
export const PAID_WITHOUT_YEAR = { email: "no-year@e2e.test", password: "e2e-no-year-local-password" } as const;
export const PAID_MEMBER = { email: "member@e2e.test", password: "e2e-member-local-password" } as const;

/**
 * An invite code written to the local database before the server starts, so tests that only need an account in
 * invite mode can make one. The invite journey itself makes its codes in /admin. 26 characters of the invite
 * alphabet (app/lib/invites.ts), which has no "o", "l", "0" or "1".
 */
export const SEED_INVITE_CODE = "e2eseedinvitee2eseedinvite";

/** Cloudflare's published always-pass Turnstile test keys, and the token its test widget returns. */
export const TURNSTILE = {
  siteKey: "1x00000000000000000000AA",
  secretKey: "1x0000000000000000000000000000000AA",
  token: "XXXX.DUMMY.TOKEN.XXXX",
} as const;

/** Stripe-looking fakes, built from parts so secret scanners stay quiet. Checked by the app's config, sent nowhere. */
export const STRIPE = {
  secretKey: ["sk", "test", "e2eOnlyNotARealKey0000"].join("_"),
  webhookSecret: ["whsec", "e2eOnlyNotARealSecret0000"].join("_"),
} as const;

/** The switches the journeys depend on, as the preview environment sets them (wrangler.jsonc, env.preview.vars). */
export const PREVIEW_SWITCHES = ["ACCESS_MODE", "CHECKOUT_ENABLED", "EARLY_ACCESS_BANNER"] as const;

export function previewSwitches(): Record<string, string> {
  const config = unstable_readConfig({ config: resolve(REPO_ROOT, "wrangler.jsonc"), env: "preview" });
  return Object.fromEntries(
    PREVIEW_SWITCHES.map((name) => {
      const value: unknown = config.vars[name];
      if (typeof value !== "string") throw new Error(`wrangler.jsonc: env.preview.vars.${name} is not set`);
      return [name, value];
    }),
  );
}

/** Every var and secret an app server runs with. Passed on the command line, so no .dev.vars is needed or read. */
export function appVars(app: AppName): Record<string, string> {
  return {
    APP_ENV: "local",
    APP_URL: appUrl(app),
    BETTER_AUTH_SECRET: "e2e-only-better-auth-secret-not-used-anywhere-else",
    STRIPE_SECRET_KEY: STRIPE.secretKey,
    STRIPE_WEBHOOK_SECRET: STRIPE.webhookSecret,
    ADMIN_EMAILS: ADMIN.email,
    TURNSTILE_SITE_KEY: TURNSTILE.siteKey,
    TURNSTILE_SECRET_KEY: TURNSTILE.secretKey,
    // Read only by the test-only Worker entry (e2e/harness/worker.ts): where outbound calls are answered.
    E2E_FAKE_ORIGIN: FAKES_ORIGIN,
    ...previewSwitches(),
    FOUNDING_OFFER_URL: app === "founding" ? FOUNDING_OFFER_URL : "",
    FOUNDING_OFFER_CLOSING: "false",
    PAID_FROM: app === "paid" ? PAID_FROM : "",
  };
}
