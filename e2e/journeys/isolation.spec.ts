/** B9. One user can't open another's client or purchase, and never sees their rows. */
import { download, expect, test } from "../fixtures.ts";
import { MAPLE, seedMapleStreet } from "../ledger.ts";

test("isolation: another user gets “Page not found” for my client and purchase, and sees none of my rows", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn({ name: "Test Owner" });
  const { clientPath } = await seedMapleStreet(page);
  await page.goto(clientPath);
  const purchasePath = (await page.getByRole("link", { name: "Edit Shelf liner" }).getAttribute("href")) ?? "";
  expect(purchasePath, "the owner's purchase page").toMatch(/^\/purchases\/[0-9a-f-]{36}$/);

  // From here on the browser is a second user.
  await accounts.createSignedIn({ name: "Test Visitor" });

  for (const [what, path] of [
    ["the client's page", clientPath],
    ["the purchase's page", purchasePath],
    ["the client's “log a purchase” page", `${clientPath}/purchases/new`],
  ] as const) {
    await test.step(`${what} is “Page not found” for the second user`, async () => {
      const response = await page.goto(path);
      expect(response?.status(), `${what}: HTTP status`).toBe(404);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await expect(page.getByText(MAPLE.client), "nothing of the owner's shows").toHaveCount(0);
    });
  }

  await test.step("the second user's client list and export have none of the owner's rows", async () => {
    await page.goto("/dashboard");
    const clients = page.getByRole("list", { name: "Active clients" });
    await expect(clients).toContainText("The Parkers (sample)");
    await expect(clients).not.toContainText(MAPLE.client);
    await page.goto("/account");
    const { text } = await download(page, "Download my data");
    expect(text).not.toContain(MAPLE.client);
    expect(text).not.toContain("Shelf liner");
  });
});
