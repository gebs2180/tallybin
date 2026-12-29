import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";

import { createFetchHandler, type RouterRequestHandler } from "../../workers/handler";
import { testEnv } from "./helpers";

const OLD = "https://tallybin.autoshed.app";
const NEW = "https://bowerkeep.autoshed.app";
/** What a deployed configuration needs that the test defaults leave empty (fakes). */
const PREVIEW = {
  APP_ENV: "preview",
  APP_URL: NEW,
  MAIL: { send: () => Promise.resolve({ ok: true as const, id: undefined }) },
  TURNSTILE_SITE_KEY: "fake",
  TURNSTILE_SECRET_KEY: "fake",
};

/** One request through the Worker's handler as the preview runs it, with a stub in place of React Router. */
async function send(url: string, init?: RequestInit) {
  const app = vi.fn<RouterRequestHandler>(() => Promise.resolve(new Response("the app")));
  const ctx = createExecutionContext();
  const env = testEnv(PREVIEW);
  const response = await createFetchHandler(app)(new Request(url, { redirect: "manual", ...init }), env, ctx);
  await waitOnExecutionContext(ctx);
  return { response, app };
}

describe("the host the app had before it was renamed", () => {
  it.each([
    ["/sign-in?utm_source=direct-note", "/sign-in?utm_source=direct-note"],
    ["/", "/"],
    ["/sign-up?invite=abc%2Bdef&x=%20", "/sign-up?invite=abc%2Bdef&x=%20"],
    ["/healthz", "/healthz"],
  ])("sends GET %s to the same place on the new host for good", async (from, to) => {
    const { response, app } = await send(`${OLD}${from}`);
    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe(`${NEW}${to}`);
    expect(app).not.toHaveBeenCalled();
  });

  it("redirects HEAD too", async () => {
    const { response, app } = await send(`${OLD}/terms`, { method: "HEAD" });
    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe(`${NEW}/terms`);
    expect(app).not.toHaveBeenCalled();
  });

  it.each(["//evil.example/x", "/%2F/evil.example/x", "/\\evil.example/x", "/@evil.example/x", "///evil.example"])(
    "never redirects %s to another host",
    async (path) => {
      const { response } = await send(`${OLD}${path}`);
      expect(response.status).toBe(308);
      const location = response.headers.get("Location") ?? "";
      expect(location.startsWith(`${NEW}/`)).toBe(true);
      expect(new URL(location).host).toBe("bowerkeep.autoshed.app");
    },
  );

  it("takes the new host from the code, not from request headers", async () => {
    const { response } = await send(`${OLD}/`, {
      headers: { "X-Forwarded-Host": "evil.example", Origin: "https://evil.example" },
    });
    expect(response.headers.get("Location")).toBe(`${NEW}/`);
  });

  it.each([
    ["POST", "/api/stripe/webhook"],
    ["POST", "/api/auth/sign-in/email"],
    ["POST", "/sign-in"],
    ["PUT", "/"],
    ["DELETE", "/account"],
    ["OPTIONS", "/api/auth/sign-in/email"],
  ])("refuses %s %s without running or redirecting it", async (method, path) => {
    const { response, app } = await send(`${OLD}${path}`, { method });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(response.headers.get("Location")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(app).not.toHaveBeenCalled();
  });

  it.each([`${OLD.replace("https", "http")}/x`, "https://TALLYBIN.autoshed.app/x", "https://tallybin.autoshed.app./x"])(
    "recognises %s as the old host",
    async (url) => {
      const { response, app } = await send(url);
      expect(response.headers.get("Location")).toBe(`${NEW}/x`);
      expect(app).not.toHaveBeenCalled();
    },
  );
});

describe("the new host", () => {
  it("serves the app without a redirect", async () => {
    const { response, app } = await send(`${NEW}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("Location")).toBeNull();
    expect(await response.text()).toBe("the app");
    expect(app).toHaveBeenCalledOnce();
  });

  it("still runs a form post", async () => {
    const { response, app } = await send(`${NEW}/sign-in`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(app).toHaveBeenCalledOnce();
  });
});
