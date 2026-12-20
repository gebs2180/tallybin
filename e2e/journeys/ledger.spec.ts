/**
 * B2 and B3. Add a client, a card and purchases; then mark returned and invoiced, with the totals right on the
 * client's page, the return list and the client list.
 */
import { expect, test } from "../fixtures.ts";
import { addDays, clearSample, MAPLE, seedMapleStreet, shownDay, today } from "../ledger.ts";

test("ledger: a new client, three purchases on one card, and the totals they make", async ({ page, accounts }) => {
  await accounts.createSignedIn();
  await clearSample(page);
  const returnBy = addDays(today(), 10);

  await test.step("“New client” opens the client's page, with nothing logged", async () => {
    await page.goto("/dashboard");
    const form = page.getByRole("region", { name: "New client" });
    await form.getByLabel("Client", { exact: true }).fill(MAPLE.client);
    await form.getByLabel("Project (optional)").fill(MAPLE.project);
    await form.getByRole("button", { name: "Add client" }).click();
    await expect(page.getByRole("heading", { name: "Maple Street · Garage" })).toBeVisible();
    await expect(page.getByText("0 purchases · 0 to return")).toBeVisible();
    await expect(page.getByText("Nothing logged yet.")).toBeVisible();
  });

  await test.step("“Save and log another” saves a kept item and keeps the store and card", async () => {
    await page.getByRole("link", { name: "Log a purchase" }).click();
    await expect(page.getByRole("heading", { name: "Log a purchase for Maple Street" })).toBeVisible();
    await page.getByLabel("Item").fill("Shelf liner");
    await page.getByLabel("Cost, tax included ($)").fill("42.50");
    await page.getByLabel("Store (optional)").fill(MAPLE.store);
    await page.getByLabel("Card (optional)").fill(MAPLE.card);
    await page.getByLabel("Status").selectOption({ label: "Kept" });
    await page.getByRole("button", { name: "Save and log another" }).click();
    await expect(page.getByText("Saved Shelf liner. Log the next one.")).toBeVisible();
    await expect(page.getByLabel("Item"), "the item is cleared for the next one").toHaveValue("");
    await expect(page.getByLabel("Cost, tax included ($)"), "the cost is cleared").toHaveValue("");
    await expect(page.getByLabel("Store (optional)"), "the store is kept").toHaveValue(MAPLE.store);
    await expect(page.getByLabel("Card (optional)"), "the card is kept").toHaveValue(MAPLE.card);
  });

  await test.step("an item to return, with a return-by day", async () => {
    await page.getByLabel("Item").fill("Drawer bins");
    await page.getByLabel("Cost, tax included ($)").fill("18.25");
    await page.getByLabel("Status").selectOption({ label: "To return" });
    await page.getByLabel("Return by (optional)").fill(returnBy);
    await page.getByRole("button", { name: "Save and log another" }).click();
    await expect(page.getByText("Saved Drawer bins. Log the next one.")).toBeVisible();
  });

  await test.step("a cost typed as “$7.05”, then “Save purchase” returns to the client's page", async () => {
    await page.getByLabel("Item").fill("Wall hooks");
    await page.getByLabel("Cost, tax included ($)").fill("$7.05");
    await page.getByLabel("Status").selectOption({ label: "Kept" });
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByRole("heading", { name: "Maple Street · Garage" })).toBeVisible();
  });

  await test.step("the client's page: 3 purchases, $67.80 bought, $18.25 to return, $49.55 owed", async () => {
    await expect(page.getByText("3 purchases · 1 to return")).toBeVisible();
    await expect(page.getByRole("heading", { name: `Bought ${shownDay(today())} · $67.80` })).toBeVisible();
    const toReturn = page.getByRole("region", { name: "Still to return" });
    await expect(toReturn.getByText("1 item · $18.25")).toBeVisible();
    await expect(toReturn, "the return-by day").toContainText(`by ${shownDay(returnBy)}`);
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await expect(owes.getByText("$49.55", { exact: true })).toBeVisible();
    await expect(owes.getByText("2 items kept")).toBeVisible();
  });

  await test.step("“Your cards” has the card, used on 3 purchases", async () => {
    await page.getByRole("link", { name: "All clients" }).click();
    await page.getByRole("link", { name: "Your cards" }).click();
    await expect(page.getByRole("heading", { name: "Your cards" })).toBeVisible();
    await expect(page.getByLabel("Card name"), "one card, named as typed").toHaveValue(MAPLE.card);
    await expect(page.getByText("Used on 3 purchases")).toBeVisible();
  });

  await test.step("the client list's row: 3 purchases · 1 to return · owes $49.55", async () => {
    await page.getByRole("link", { name: "All clients" }).click();
    const row = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Maple Street");
    await expect(row).toContainText("3 purchases · 1 to return · owes $49.55");
    await expect(page.getByRole("link", { name: /^1 item to return/ })).toBeVisible();
  });

  await test.step("a cost that isn't an amount is refused and nothing is saved", async () => {
    await page.getByRole("link", { name: /Maple Street/ }).click();
    await page.getByRole("link", { name: "Log a purchase" }).click();
    await page.getByLabel("Item").fill("Mystery box");
    await page.getByLabel("Cost, tax included ($)").fill("abc");
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByText("Check the highlighted fields.")).toBeVisible();
    await expect(page.getByText("Enter the cost in dollars, such as 89.94.")).toBeVisible();
    await page.getByRole("link", { name: "Back to Maple Street" }).click();
    await expect(page.getByText("3 purchases · 1 to return"), "still three purchases").toBeVisible();
    await expect(page.getByText("Mystery box")).toHaveCount(0);
  });
});

test("ledger: returned and invoiced items change the totals on every page that shows them", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();
  const { clientPath } = await seedMapleStreet(page);

  await test.step("the return list has the one item to return, $18.25", async () => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /^1 item to return/ }).click();
    await expect(page.getByRole("heading", { name: "To return" })).toBeVisible();
    await expect(page.getByText("1 item · $18.25, soonest return-by day first.")).toBeVisible();
    const row = page.getByRole("list", { name: "Items to return" }).getByRole("listitem");
    await expect(row).toContainText("Drawer bins");
    await expect(row.getByRole("link", { name: "Maple Street" })).toBeVisible();
  });

  await test.step("“Mark returned” empties the return list", async () => {
    await page.getByRole("button", { name: "Mark Drawer bins as returned" }).click();
    await expect(page.getByText("Nothing to return across your clients.")).toBeVisible();
  });

  await test.step("the client's page: 0 to return, returned today, still $49.55 owed", async () => {
    await page.goto(clientPath);
    await expect(page.getByText("3 purchases · 0 to return")).toBeVisible();
    await expect(
      page.getByText(`returned ${shownDay(today())}`),
      "Drawer bins shows the day it went back",
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Still to return" })).toContainText("Nothing waiting to go back.");
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await expect(owes.getByText("$49.55", { exact: true }), "returning changes nothing owed").toBeVisible();
  });

  await test.step("“Mark as invoiced” moves both kept items off what the client owes", async () => {
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await owes.getByRole("button", { name: "Mark as invoiced" }).click();
    await expect(owes.getByText("Marked 2 items as invoiced.")).toBeVisible();
    await expect(owes.getByText("$0.00", { exact: true })).toBeVisible();
    await expect(owes.getByText("0 items kept")).toBeVisible();
    await expect(owes.getByText("Already invoiced (2)")).toBeVisible();
  });

  await test.step("the client list's row drops “to return” and “owes”", async () => {
    await page.getByRole("link", { name: "All clients" }).click();
    const row = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(row).toContainText("3 purchases");
    await expect(row, "nothing to return").not.toContainText("to return");
    await expect(row, "nothing owed").not.toContainText("owes");
    await expect(page.getByText("Nothing to return right now.")).toBeVisible();
  });

  await test.step("“Undo” on an invoiced item puts $7.05 back on what the client owes", async () => {
    await page.getByRole("link", { name: /Maple Street/ }).click();
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await owes.getByText("Already invoiced (2)").click();
    await owes.getByRole("button", { name: "Put Wall hooks back on what the client owes" }).click();
    await expect(owes.getByText("Put back on what the client owes.")).toBeVisible();
    await expect(owes.getByText("$7.05", { exact: true })).toBeVisible();
    await expect(owes.getByText("1 item kept")).toBeVisible();
  });

  await test.step("the status picker on a row moves it to “Still to return”", async () => {
    await page.getByLabel("Status of Shelf liner").selectOption({ label: "To return" });
    const toReturn = page.getByRole("region", { name: "Still to return" });
    await expect(toReturn.getByText("1 item · $42.50")).toBeVisible();
    await expect(page.getByText("3 purchases · 1 to return")).toBeVisible();
  });
});
