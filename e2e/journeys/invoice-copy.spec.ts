/** B3. "Copied. Paste it into your invoice." shows only while the copied text is what the client owes. */
import { expect, test } from "../fixtures.ts";
import { addClient, clearSample, logPurchase } from "../ledger.ts";

test("invoice: keeping another item after “Copy for invoice” takes the “Copied” message away", async ({
  page,
  context,
  accounts,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await accounts.createSignedIn();
  await clearSample(page);
  const clientPath = await addClient(page, "Maple Street");
  await logPurchase(page, clientPath, { item: "Shelf liner", cost: "42.50", status: "kept" });
  await logPurchase(page, clientPath, { item: "Wall hooks", cost: "7.05", status: "undecided" });

  await page.goto(clientPath);
  const owes = page.getByRole("region", { name: "Client owes you for product" });
  await owes.getByRole("button", { name: "Copy for invoice" }).click();
  await expect(owes.getByText("Copied. Paste it into your invoice.")).toBeVisible();

  await page.getByLabel("Status of Wall hooks").selectOption({ label: "Kept" });
  await expect(owes.getByText("2 items kept")).toBeVisible();
  await expect(owes.getByText("Copied. Paste it into your invoice."), "the copy lacks Wall hooks").toHaveCount(0);

  await owes.getByRole("button", { name: "Copy for invoice" }).click();
  await expect(owes.getByText("Copied. Paste it into your invoice.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Total: $49.55");
});
