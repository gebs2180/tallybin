/**
 * Checkout is off in early access. This holds it off: if a change turns it on (the preview switch in
 * wrangler.jsonc, or the code that reads it), this fails.
 */
import { expect, test } from "../fixtures.ts";

test("checkout is off: no buy button, and starting a checkout is refused", async ({ page, accounts, baseURL }) => {
  await accounts.createSignedIn();
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: /Buy with Stripe/ }), "no buy button on the page").toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Example product" }), "no product on the page").toHaveCount(0);

  const response = await page.request.post("/dashboard", {
    form: { intent: "checkout", productId: "example-product" },
    headers: { Origin: baseURL ?? "" },
    maxRedirects: 0,
  });
  expect(response.status(), "starting a checkout is refused with 404, not sent to Stripe").toBe(404);
  expect(response.headers().location, "no redirect to Checkout").toBeUndefined();
});
