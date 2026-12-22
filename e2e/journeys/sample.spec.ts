/** B4. Clearing the sample data a new account starts with. */
import { expect, test } from "../fixtures.ts";
import { addClient } from "../ledger.ts";

test("sample data: “Clear sample data” leaves an empty account", async ({ page, accounts }) => {
  await accounts.createSignedIn();

  await test.step("a new account shows the sample notice and the sample client", async () => {
    await page.goto("/dashboard");
    await expect(page.getByText("Sample data. The Parkers are made up")).toBeVisible();
    await expect(page.getByRole("list", { name: "Active clients" })).toContainText("The Parkers (sample)");
  });

  await test.step("clearing says so and empties the client list and the return summary", async () => {
    await page.getByRole("button", { name: "Clear sample data" }).click();
    await expect(page.getByText("Sample data cleared.")).toBeVisible();
    await expect(page.getByText("No clients yet. Add your first one to start logging purchases.")).toBeVisible();
    await expect(page.getByText("Nothing to return right now.")).toBeVisible();
    await expect(page.getByText("Sample data. The Parkers are made up"), "the notice is gone").toHaveCount(0);
  });

  await test.step("“Your cards” has no cards left", async () => {
    await page.getByRole("link", { name: "Your cards" }).click();
    await expect(page.getByText("No cards yet.")).toBeVisible();
  });
});

test("sample data: a real purchase on the sample client keeps the client when the sample is cleared", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();

  await test.step("a real purchase logged for The Parkers makes seven", async () => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /The Parkers \(sample\)/ }).click();
    await page.getByRole("link", { name: "Log a purchase" }).click();
    await page.getByLabel("Item").fill("Real basket");
    await page.getByLabel("Cost, tax included ($)").fill("12.00");
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByText("7 purchases · 2 to return · 2 undecided")).toBeVisible();
  });

  await test.step("clearing keeps the client, without the Sample badge, with just that purchase", async () => {
    await page.getByRole("button", { name: "Clear sample data" }).click();
    await expect(page.getByText("Sample data cleared.")).toBeVisible();
    const row = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(row, "the client is still listed").toHaveCount(1);
    await expect(row).toContainText("The Parkers (sample)");
    await expect(row).toContainText("1 purchase");
    await expect(row.getByText("Sample", { exact: true }), "no Sample badge: it's the user's own now").toHaveCount(0);
  });

  await test.step("the client's page has the real purchase and none of the six sample ones", async () => {
    await page.getByRole("link", { name: /The Parkers \(sample\)/ }).click();
    await expect(page.getByText("1 purchase · 0 to return · 1 undecided")).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit Real basket" })).toBeVisible();
    await expect(page.getByText("6 clear pantry bins")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /^Bought .* · \$12\.00$/ })).toBeVisible();
  });
});

test("sample data: a sample purchase moved to a real client is kept when the sample is cleared", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();
  const clientPath = await addClient(page, "Maple Street", "Garage");

  await test.step("a sample purchase is renamed and moved to the real client", async () => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /The Parkers \(sample\)/ }).click();
    await page.getByRole("link", { name: "Edit 6 clear pantry bins" }).click();
    await page.getByLabel("Item").fill("Maple Street bins");
    await page.getByLabel("Client").selectOption({ label: "Maple Street · Garage" });
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(clientPath);
    await expect(page.getByRole("link", { name: "Edit Maple Street bins" })).toBeVisible();
  });

  await test.step("the notice says what clearing removes and what stays", async () => {
    await page.goto("/dashboard");
    await expect(page.getByText("Purchases you added yourself or moved to your own clients stay")).toBeVisible();
    await expect(page.getByText("even ones you edited")).toBeVisible();
  });

  await test.step("clearing says what was kept, and leaves the real client with its purchase", async () => {
    await page.getByRole("button", { name: "Clear sample data" }).click();
    await expect(page.getByText("Sample data cleared.")).toBeVisible();
    await expect(page.getByText("The purchases you added or moved to your own clients are still here.")).toBeVisible();
    const row = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(row, "only the real client is left").toHaveCount(1);
    await expect(row).toContainText("Maple Street");
    await expect(row).toContainText("$89.94");
  });

  await test.step("the client's page still has it", async () => {
    await page.goto(clientPath);
    await expect(page.getByRole("link", { name: "Edit Maple Street bins" })).toBeVisible();
    await expect(page.getByText("1 purchase · 0 to return")).toBeVisible();
  });
});
