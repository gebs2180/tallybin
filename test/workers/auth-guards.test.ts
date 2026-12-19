/**
 * Every page or endpoint that isn't public must turn anonymous visitors away in its loader AND its action.
 * When you add a route, either add it to PUBLIC_ROUTES (and say why) or let this test cover it.
 */
import { describe, expect, it } from "vitest";

import { getAuth } from "~/lib/auth.server";
import * as dashboard from "~/routes/dashboard";
import * as signIn from "~/routes/sign-in";

import { createAppContext, createSignedInUser, get, post, routeArgs, thrownBy } from "./helpers";

interface RouteModule {
  loader?: (args: ReturnType<typeof routeArgs>) => unknown;
  action?: (args: ReturnType<typeof routeArgs>) => unknown;
}

const routeModules = import.meta.glob<RouteModule>("/app/routes/*.{ts,tsx}", { eager: true });

/** Routes anyone may call. Everything else needs a signed-in user. */
const PUBLIC_ROUTES = new Set([
  "home",
  // Plain pages: what is stored, and the terms.
  "privacy",
  "terms",
  "sign-in",
  "sign-up",
  "forgot-password",
  "reset-password",
  "verify-email",
  "healthz",
  // Better Auth's own endpoints check their own sessions and tokens.
  "api.auth",
  // Authenticated by the Stripe signature instead of a session.
  "api.stripe-webhook",
]);

/** Where each protected route lives, so the redirect back after sign-in can be checked. */
const PROTECTED_PATHS: Record<string, string> = {
  dashboard: "/dashboard?tab=notes",
  client: "/clients/guard-client",
  "purchase-new": "/clients/guard-client/purchases/new",
  "purchase-edit": "/purchases/guard-purchase",
  "to-return": "/to-return",
  cards: "/cards",
  feedback: "/feedback",
  "checkout-success": "/checkout/success?session_id=cs_test_guard",
  account: "/account",
  "account.export-csv": "/account/export.csv",
  // Owner only: requireAdmin, which starts with requireUser (test/workers/admin.test.ts covers the owner check).
  admin: "/admin",
  "admin.waitlist-csv": "/admin/waitlist.csv",
};

const routeName = (file: string) => file.replace(/^.*\/routes\//, "").replace(/\.tsx?$/, "");
const protectedRoutes = Object.entries(routeModules)
  .map(([file, module]) => ({ name: routeName(file), module }))
  .filter(({ name, module }) => !PUBLIC_ROUTES.has(name) && (module.loader || module.action));

describe("auth guards", () => {
  it("knows every route", () => {
    const names = Object.keys(routeModules).map(routeName);
    expect(names.length).toBeGreaterThan(PUBLIC_ROUTES.size);
    for (const name of PUBLIC_ROUTES) expect(names).toContain(name);
    expect(protectedRoutes.map(({ name }) => name).sort()).toEqual(Object.keys(PROTECTED_PATHS).sort());
  });

  describe.each(protectedRoutes)("$name", ({ name, module }) => {
    const path = PROTECTED_PATHS[name] ?? `/${name}`;
    const signInRedirect = `/sign-in?${new URLSearchParams({ redirectTo: path }).toString()}`;

    it.runIf(module.loader)("loader sends anonymous visitors to sign-in and back", async () => {
      const { context } = createAppContext();
      const thrown = await thrownBy(() => module.loader?.(routeArgs(get(path), context)));
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).status).toBe(302);
      expect((thrown as Response).headers.get("Location")).toBe(signInRedirect);
    });

    it.runIf(module.action)("action turns anonymous callers away", async () => {
      const { context } = createAppContext();
      const thrown = await thrownBy(() => module.action?.(routeArgs(post(path, { intent: "add-note" }), context)));
      expect(thrown).toBeInstanceOf(Response);
      expect((thrown as Response).headers.get("Location")).toBe(signInRedirect);
    });

    it.runIf(module.loader)("rejects a forged session cookie", async () => {
      const { context } = createAppContext();
      const forged = "better-auth.session_token=forged.value";
      const thrown = await thrownBy(() => module.loader?.(routeArgs(get(path, forged), context)));
      expect((thrown as Response).headers.get("Location")).toBe(signInRedirect);
    });
  });
});

describe("signed-in access", () => {
  it("lets a signed-in user in", async () => {
    const alice = await createSignedInUser("alice@example.test", "Alice");
    const { context } = createAppContext();
    const data = await dashboard.loader(routeArgs(get("/dashboard", alice.cookie), context));
    expect(data.user).toEqual({ name: "Alice", email: "alice@example.test" });
    expect(data.clients).toEqual([]);
  });

  it("validates new clients", async () => {
    const carol = await createSignedInUser("carol@example.test");
    const { context } = createAppContext();
    const result = await dashboard.action(
      routeArgs(post("/dashboard", { intent: "add-client", label: "   ", project: "" }, carol.cookie), context),
    );
    expect(result).toMatchObject({
      init: { status: 400 },
      data: { errors: { label: "Give the client a name or nickname." } },
    });
  });

  it("sends signed-in visitors on from the sign-in page, to same-site paths only", async () => {
    const dave = await createSignedInUser("dave@example.test");
    for (const [redirectTo, expected] of [
      ["/dashboard?tab=notes", "/dashboard?tab=notes"],
      ["//evil.example/phish", "/dashboard"],
      ["https://evil.example/", "/dashboard"],
    ] as const) {
      const { context } = createAppContext();
      const path = `/sign-in?${new URLSearchParams({ redirectTo }).toString()}`;
      const thrown = await thrownBy(() => signIn.loader(routeArgs(get(path, dave.cookie), context)));
      expect((thrown as Response).headers.get("Location")).toBe(expected);
    }
  });

  it("won't sign in a user whose email isn't confirmed", async () => {
    const { app } = createAppContext();
    const auth = getAuth(app);
    const password = `test-password-${crypto.randomUUID()}`;
    await auth.api.signUpEmail({ body: { name: "Erin", email: "erin@example.test", password } });
    const response = await auth.api.signInEmail({
      body: { email: "erin@example.test", password },
      asResponse: true,
    });
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});
