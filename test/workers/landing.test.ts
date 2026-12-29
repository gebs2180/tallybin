/** Page-view counting, and the parts of the app that are switched off while it is a landing page. */
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { pageView } from "~/db/schema";
import { getAuth } from "~/lib/auth.server";
import { ConfigError, parseConfig } from "~/lib/config.server";
import * as dashboard from "~/routes/dashboard";
import * as home from "~/routes/home";
import * as signUp from "~/routes/sign-up";

import { createFetchHandler } from "../../workers/handler";
import { APP_URL, createAppContext, createSignedInUser, get, post, routeArgs, testEnv, thrownBy } from "./helpers";

const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36";
const html = () => Promise.resolve(new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }));

async function visit(path: string, headers: Record<string, string> = {}, method = "GET") {
  const ctx = createExecutionContext();
  const request = new Request(new URL(path, APP_URL), { method, headers: { "User-Agent": BROWSER, ...headers } });
  await createFetchHandler(html)(request, testEnv(), ctx);
  await waitOnExecutionContext(ctx);
}

describe("page views", () => {
  it("counts people on the home page by day and source, and nothing else", async () => {
    await visit("/?utm_source=ads");
    await visit("/?utm_source=ads&gclid=abc");
    await visit("/?utm_source=direct-note");
    await visit("/");

    await visit("/sign-in");
    await visit("/", {}, "HEAD");
    await visit("/", {}, "POST");
    await visit("/", { "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" });
    await visit("/", { "User-Agent": "smoke-test/1.0" });
    await visit("/", { "Sec-Purpose": "prefetch" });
    await visit("/", { Cookie: "__Secure-better-auth.session_token=x" });

    const rows = await createAppContext().app.db.select().from(pageView);
    const day = new Date().toISOString().slice(0, 10);
    expect(rows.sort((a, b) => a.utmSource.localeCompare(b.utmSource))).toEqual([
      { day, utmSource: "ads", views: 2 },
      { day, utmSource: "direct-note", views: 1 },
      { day, utmSource: "none", views: 1 },
    ]);
  });
});

describe("with sign-up and checkout switched off", () => {
  const off = () => testEnv({ ACCESS_MODE: "closed", CHECKOUT_ENABLED: "false" });

  it("is the default", () => {
    const config = parseConfig({
      APP_ENV: "local",
      APP_URL,
      EMAIL_FROM: "App <noreply@autoshed.app>",
      BETTER_AUTH_SECRET: "a".repeat(32),
    });
    expect(config.features).toEqual({ waitlist: true, access: "closed", checkout: false });
    expect(config.adminEmails).toEqual([]);
    expect(config.turnstile).toBeUndefined();
  });

  it("refuses sign-up at the page and at the API", async () => {
    const { context, app } = createAppContext(off());
    expect(await thrownBy(() => signUp.loader(routeArgs(get("/sign-up"), context)))).toMatchObject({
      init: { status: 404 },
    });
    const response = await getAuth(app).handler(
      new Request(`${APP_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: APP_URL },
        body: JSON.stringify({ name: "X", email: "x@example.test", password: "long-enough-password" }),
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("not enabled");
  });

  it("refuses checkout, even for a signed-in user", async () => {
    const user = await createSignedInUser("buyer@example.test");
    const { context } = createAppContext(off());
    const result = await dashboard.action(
      routeArgs(post("/dashboard", { intent: "checkout", productId: "example" }, user.cookie), context),
    );
    expect(result).toMatchObject({ init: { status: 404 } });
  });

  it("refuses half a Turnstile setup", () => {
    expect(() => parseConfig({ ...testEnv({ TURNSTILE_SITE_KEY: "only-the-site-key" }) })).toThrow(/set together/);
  });
});

function problemsFor(env: Record<string, unknown>): string[] {
  try {
    parseConfig(env);
    return [];
  } catch (error) {
    if (error instanceof ConfigError) return error.problems;
    throw error;
  }
}

/** A deployed environment with everything but the landing-page stack's settings. Fake values only. */
const deployed = {
  APP_ENV: "preview",
  APP_URL: "https://app.example.com",
  EMAIL_FROM: "App <noreply@autoshed.app>",
  BETTER_AUTH_SECRET: "a".repeat(32),
  MAIL: { send: () => Promise.resolve({ ok: true, id: undefined }) },
  STRIPE_SECRET_KEY: ["sk", "test", "landingTestOnly0000"].join("_"),
  STRIPE_WEBHOOK_SECRET: ["whsec", "landingTestOnly0000"].join("_"),
};

describe("the landing-page stack's settings", () => {
  it("are required deployed while it is on", () => {
    const problems = problemsFor(deployed);
    expect(problems.some((problem) => problem.startsWith("ADMIN_EMAILS is required"))).toBe(true);
    expect(problems.some((problem) => problem.startsWith("TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are"))).toBe(
      true,
    );
    const config = parseConfig({
      ...deployed,
      ADMIN_EMAILS: "owner@example.test",
      TURNSTILE_SITE_KEY: "site-key",
      TURNSTILE_SECRET_KEY: "turnstile-test-secret",
    });
    expect(config.turnstile).toEqual({ siteKey: "site-key", secretKey: "turnstile-test-secret" });
    expect(config.adminEmails).toEqual(["owner@example.test"]);
  });

  it('refuse a deploy with WAITLIST_ENABLED "true" and no Turnstile keys, in the template\'s words', () => {
    expect(problemsFor({ ...deployed, WAITLIST_ENABLED: "true", ADMIN_EMAILS: "owner@example.test" })).toEqual([
      'TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are required while WAITLIST_ENABLED is "true" (or set WAITLIST_ENABLED to "false")',
    ]);
  });

  it("aren't needed while it is off, and Turnstile isn't read", () => {
    const config = parseConfig({ ...deployed, WAITLIST_ENABLED: "false", TURNSTILE_SITE_KEY: "only-the-site-key" });
    expect(config.features.waitlist).toBe(false);
    expect(config.adminEmails).toEqual([]);
    expect(config.turnstile).toBeUndefined();
    // ADMIN_EMAILS still names the owner (usage counts in /admin, alerts) when it's set, so it must be addresses.
    expect(() => parseConfig({ ...deployed, WAITLIST_ENABLED: "false", ADMIN_EMAILS: "not an address" })).toThrow(
      /ADMIN_EMAILS/,
    );
  });

  it("still need ADMIN_EMAILS deployed while sign-up is by invite, with the waitlist off", () => {
    expect(problemsFor({ ...deployed, WAITLIST_ENABLED: "false", ACCESS_MODE: "invite" }).join()).toContain(
      "ADMIN_EMAILS is required",
    );
  });

  it("refuse half a Turnstile setup", () => {
    expect(() => parseConfig({ ...testEnv({ TURNSTILE_SITE_KEY: "only-the-site-key" }) })).toThrow(/set together/);
    expect(() => parseConfig({ ...testEnv({ TURNSTILE_SECRET_KEY: "only-the-secret" }) })).toThrow(/set together/);
  });

  it("refuse an admin list that isn't email addresses", () => {
    expect(() => parseConfig({ ...testEnv(), ADMIN_EMAILS: "owner@example.test, owner" })).toThrow(/ADMIN_EMAILS/);
  });

  it("refuse a switch that isn't true or false", () => {
    expect(problemsFor({ ...testEnv(), WAITLIST_ENABLED: "yes" }).join()).toContain("WAITLIST_ENABLED");
  });
});

describe("with the landing-page stack off", () => {
  // Turnstile isn't read while it is off, so the waitlist must not take sign-ups without it.
  it("refuses waitlist posts", async () => {
    const { context } = createAppContext(testEnv({ WAITLIST_ENABLED: "false" }));
    expect(
      await thrownBy(() => home.action(routeArgs(post("/", { email: "off@example.test" }), context))),
    ).toMatchObject({ init: { status: 404 } });
  });
});
