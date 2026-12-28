/**
 * What a first-time organizer needs told, or kept safe from, between the invite and a first receipt: where to open the
 * confirmation link, how to log a receipt that is part kept and part returned, and the return-by day of an undecided
 * purchase.
 */
import { randomUUID } from "node:crypto";

import { expect, test } from "../fixtures.ts";
import { SEED_INVITE_CODE } from "../harness/env.ts";
import { addClient, addDays, clearSample, logPurchase, shownDay, today } from "../ledger.ts";

test("first use: “Check your email” says where to open the link", async ({ page }) => {
  await page.goto(`/sign-up?invite=${SEED_INVITE_CODE}`);
  await page.getByLabel("Name").fill("Test Organizer");
  await page.getByLabel("Email").fill(`first-use-${randomUUID().slice(0, 12)}@e2e.test`);
  await page.getByLabel("Password").fill("a long enough test passphrase");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page.getByText("Open it on this phone, in this same browser")).toBeVisible();
});

test("first use: a receipt that is part kept, part returned is logged as two purchases", async ({ page, accounts }) => {
  await accounts.createSignedIn();
  await clearSample(page);
  const clientPath = await addClient(page, "Maple Street");
  const returnBy = addDays(today(), 3);
  const status = page.getByLabel("Status");
  const returnByField = page.getByLabel("Return by (optional)");

  await test.step("Status says to log two when only some of it goes back", async () => {
    await page.goto(`${clientPath}/purchases/new`);
    await expect(status).toHaveAccessibleDescription(
      "Some of it going back? Log two: what stays, then what goes back.",
    );
  });

  await test.step("after “Save and log another”, the status and return-by day start over; the store stays", async () => {
    await page.getByLabel("Item").fill("Bins going back");
    await page.getByLabel("Cost, tax included ($)").fill("31.50");
    await page.getByLabel("Store (optional)").fill("Hardware store");
    await status.selectOption({ label: "To return" });
    await returnByField.fill(returnBy);
    await page.getByRole("button", { name: "Save and log another" }).click();
    await expect(page.getByText("Saved Bins going back. Log the next one.")).toBeVisible();
    await expect(status, "the status is back to the default").toHaveValue("undecided");
    await expect(returnByField, "the return-by day is empty").toHaveValue("");
    await expect(page.getByLabel("Store (optional)"), "the store is kept").toHaveValue("Hardware store");
  });

  await test.step("the same after a returned purchase: its “Returned on” day goes too", async () => {
    await page.getByLabel("Item").fill("Bins already back");
    await page.getByLabel("Cost, tax included ($)").fill("9.00");
    await status.selectOption({ label: "Returned" });
    await page.getByLabel("Returned on (optional)").fill(today());
    await page.getByRole("button", { name: "Save and log another" }).click();
    await expect(page.getByText("Saved Bins already back. Log the next one.")).toBeVisible();
    await expect(status).toHaveValue("undecided");
    await expect(page.getByLabel("Returned on (optional)")).toHaveCount(0);
  });

  await test.step("a refused save keeps the status and return-by day that were typed", async () => {
    await page.getByLabel("Item").fill("Bins that stay");
    await page.getByLabel("Cost, tax included ($)").fill("abc");
    await status.selectOption({ label: "To return" });
    await returnByField.fill(returnBy);
    await page.getByRole("button", { name: "Save and log another" }).click();
    await expect(page.getByText("Check the highlighted fields.")).toBeVisible();
    await expect(status).toHaveValue("to_return");
    await expect(returnByField).toHaveValue(returnBy);
  });

  await test.step("the second half is saved as kept: $31.50 to return, $52.70 owed", async () => {
    await page.getByLabel("Cost, tax included ($)").fill("52.70");
    await status.selectOption({ label: "Kept" });
    await returnByField.fill("");
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByText("3 purchases · 1 to return")).toBeVisible();
    await expect(page.getByRole("region", { name: "Still to return" }).getByText("1 item · $31.50")).toBeVisible();
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await expect(owes.getByText("$52.70", { exact: true })).toBeVisible();
  });
});

test("first use: an undecided purchase shows its return-by day, and nothing when it has none", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();
  await clearSample(page);
  const clientPath = await addClient(page, "Maple Street");
  const returnBy = addDays(today(), 3);
  await logPurchase(page, clientPath, { item: "Wall hooks", cost: "7.05", status: "undecided", returnBy });
  await logPurchase(page, clientPath, { item: "Shelf liner", cost: "42.50", status: "undecided" });

  await page.goto(clientPath);
  const purchases = page.getByRole("region", { name: "Purchases" }).getByRole("listitem");
  await expect(purchases.filter({ hasText: "Wall hooks" })).toContainText(`return by ${shownDay(returnBy)}`);
  await expect(purchases.filter({ hasText: "Shelf liner" })).toBeVisible();
  await expect(purchases.filter({ hasText: "Shelf liner" }), "no empty label").not.toContainText("return by");
});
