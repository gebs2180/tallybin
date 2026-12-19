import { type RouteConfig, index, route } from "@react-router/dev/routes";

/**
 * Route table. Pages that need a signed-in user call `requireUser` in their loader AND action (see auth.server.ts);
 * test/workers/auth-guards.test.ts lists them, so add new protected pages there too.
 */
export default [
  index("routes/home.tsx"),
  route("privacy", "routes/privacy.tsx"),
  route("terms", "routes/terms.tsx"),

  // Auth pages
  route("sign-up", "routes/sign-up.tsx"),
  route("sign-in", "routes/sign-in.tsx"),
  route("forgot-password", "routes/forgot-password.tsx"),
  route("reset-password", "routes/reset-password.tsx"),
  route("verify-email", "routes/verify-email.tsx"),

  // Signed-in pages
  route("dashboard", "routes/dashboard.tsx"),
  route("clients/:clientId", "routes/client.tsx"),
  route("clients/:clientId/purchases/new", "routes/purchase-new.tsx"),
  route("purchases/:purchaseId", "routes/purchase-edit.tsx"),
  route("to-return", "routes/to-return.tsx"),
  route("cards", "routes/cards.tsx"),
  route("feedback", "routes/feedback.tsx"),
  route("checkout/success", "routes/checkout-success.tsx"),
  route("account", "routes/account.tsx"),

  // Owner only (requireAdmin)
  route("admin", "routes/admin.tsx"),

  // Resource routes (no UI)
  route("account/export.csv", "routes/account.export-csv.ts"),
  route("admin/waitlist.csv", "routes/admin.waitlist-csv.ts"),
  route("api/auth/*", "routes/api.auth.ts"),
  route("api/stripe/webhook", "routes/api.stripe-webhook.ts"),
  route("healthz", "routes/healthz.ts"),
] satisfies RouteConfig;
