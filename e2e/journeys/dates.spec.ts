/** B4. Days are the organizer's own: a US evening is already the next day in UTC. A half-typed day is never dropped. */
import { expect, test } from "../fixtures.ts";
import { addClient, addDays, clearSample, logPurchase, today } from "../ledger.ts";

test.describe("on a US evening", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("the client list and the return list agree that an item due today isn't past its day", async ({
    page,
    accounts,
  }) => {
    // 03:00 UTC is still the evening before in Los Angeles, all year.
    await page.clock.setFixedTime(new Date(`${today()}T03:00:00Z`));
    const localDay = addDays(today(), -1);
    await accounts.createSignedIn();
    await clearSample(page);
    const clientPath = await addClient(page, "Maple Street");
    await logPurchase(page, clientPath, { item: "Wall hooks", cost: "7.05", status: "to_return", returnBy: localDay });

    await page.goto("/to-return");
    await expect(page.getByText("Return by", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Was due", { exact: false })).toHaveCount(0);

    await page.goto("/dashboard");
    const summary = page.getByRole("link", { name: "1 item to return" });
    await expect(summary).toBeVisible();
    await expect(summary, "due today isn't past the day").not.toContainText("past the return-by day");

    // An item from the day before is past it.
    await logPurchase(page, clientPath, {
      item: "Shelf liner",
      cost: "42.50",
      status: "to_return",
      returnBy: addDays(localDay, -1),
    });
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "2 items to return" })).toContainText("1 past the return-by day");
  });
});

test("a half-typed return-by day stops the save, instead of saving without a day", async ({ page, accounts }) => {
  await accounts.createSignedIn();
  await clearSample(page);
  const clientPath = await addClient(page, "Maple Street");
  await page.goto(`${clientPath}/purchases/new`);
  await page.getByLabel("Item").fill("Wall hooks");
  await page.getByLabel("Cost").fill("7.05");
  const returnBy = page.getByLabel("Return by (optional)");
  await returnBy.click();
  await returnBy.press("Home");
  await page.keyboard.type("0115");
  await page.getByRole("button", { name: "Save purchase" }).click();

  await expect(returnBy, "the unfinished day takes the focus").toBeFocused();
  await expect(page).toHaveURL(new RegExp(`${clientPath}/purchases/new$`));

  const day = addDays(today(), 7);
  await returnBy.fill(day);
  await page.getByRole("button", { name: "Save purchase" }).click();
  await expect(page).toHaveURL(new RegExp(`${clientPath}$`));
  await expect(page.getByRole("link", { name: "Edit Wall hooks", exact: true })).toBeVisible();
});
