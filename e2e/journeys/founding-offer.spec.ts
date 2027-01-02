/**
 * The founding-year offer on the client list. It runs twice: in `invite`, where no payment link is set (as it ships),
 * and in `founding`, where one is. The account is eight days old. The payment link is checked, never opened.
 */
import { expect, signIn, test } from "../fixtures.ts";
import { FOUNDING_OFFER_URL, WEEK_OLD } from "../harness/env.ts";
import { addClient, logPurchase } from "../ledger.ts";

test("the founding offer shows after a real purchase, and only while a payment link is set", async ({ page, app }) => {
  const offered = app === "founding";
  const offer = page.getByRole("region", { name: "Founding year: $99, once" });
  const clients = page.getByRole("heading", { name: "Clients", level: 1 });

  await test.step("sign in, a week after signing up, with nothing logged: no offer", async () => {
    await signIn(page, WEEK_OLD);
    await page.goto("/dashboard");
    await expect(clients).toBeVisible();
    await expect(offer, "no offer before a real purchase").toHaveCount(0);
  });

  await test.step("log a purchase for a client", async () => {
    const clientPath = await addClient(page, "Maple Street");
    await logPurchase(page, clientPath, { item: "Shelf liner", cost: "42.50", status: "kept" });
  });

  await test.step(offered ? "the offer is on the client list" : "still no offer, and no price", async () => {
    await page.goto("/dashboard");
    await expect(clients).toBeVisible();
    if (!offered) {
      await expect(offer, "no offer").toHaveCount(0);
      await expect(page.getByText("$99"), "nothing on the page says $99").toHaveCount(0);
      return;
    }
    await expect(offer, "the offer").toBeVisible();
    const closes = offer.getByText(/open to you until \w+ \d+, \d{4}, \d+:\d\d [AP]M Eastern\./);
    await expect(closes, "the offer names this account's own closing time").toBeVisible();
    await expect(offer.getByText("After that date a year is $120.")).toBeVisible();
    const before = await closes.textContent();
    await page.reload();
    await expect(closes, "opening the page again doesn't move the closing time").toHaveText(before ?? "");
    await expect(offer.getByText("Pay with the email you use for Bowerkeep")).toBeVisible();
    await expect(
      offer.getByRole("link", { name: "Pay $99 on Stripe" }),
      "the button is the payment link, with nothing added",
    ).toHaveAttribute("href", FOUNDING_OFFER_URL);
  });

  if (offered) {
    await test.step("read the terms", async () => {
      await offer.getByRole("link", { name: "Read the terms" }).click();
      await expect(page).toHaveURL(/\/terms$/);
    });
  }
});
