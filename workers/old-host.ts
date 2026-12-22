/**
 * The app was renamed on 2026-12-21, and its first address keeps working: a page asked for there answers with a
 * permanent redirect to the same path on the new address. Nothing else is served there, so sign-in, forms and the
 * Stripe webhook exist at one address only (Better Auth trusts APP_URL alone).
 */
export const OLD_HOST = "tallybin.autoshed.app";

/** Same as `env.preview.vars.APP_URL` in wrangler.jsonc (test/node/app-name.test.ts holds them together). */
export const NEW_ORIGIN = "https://bowerkeep.autoshed.app";

/** The answer to a request for the old host, or null for any other host. */
export function answerForOldHost(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.hostname.replace(/\.$/, "") !== OLD_HOST) return null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(`This app has moved to ${NEW_ORIGIN}\n`, {
      status: 405,
      headers: { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  // Joined as text, never resolved against the origin: `new URL("//evil.example", origin)` would leave the host.
  return new Response(null, { status: 308, headers: { Location: `${NEW_ORIGIN}${url.pathname}${url.search}` } });
}
