/** B5. A long name with no spaces, such as an email address, wraps on a small phone instead of leaving its box. */
import { expect, test } from "../fixtures.ts";
import { findOverflow } from "../harness/worst-case.ts";
import { addClient, clearSample, logPurchase } from "../ledger.ts";

const SOLID_NAME = "Featherstonehaugh".repeat(4).slice(0, 60);

for (const width of [320, 375]) {
  test(`a long unbroken client name fits at ${width}px`, async ({ page, accounts }) => {
    await page.setViewportSize({ width, height: 740 });
    await accounts.createSignedIn();
    await clearSample(page);
    const clientPath = await addClient(page, SOLID_NAME, SOLID_NAME.toUpperCase());
    await logPurchase(page, clientPath, { item: "Wall hooks", cost: "7.05", status: "kept" });

    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: SOLID_NAME })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of the client list").toEqual([]);

    await page.goto(`${clientPath}/purchases/new`);
    await expect(page.getByRole("link", { name: `Back to ${SOLID_NAME}` })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of the new purchase page").toEqual([]);

    await page.goto(clientPath);
    await page.getByRole("link", { name: "Edit Wall hooks", exact: true }).click();
    await expect(page.getByRole("link", { name: `Back to ${SOLID_NAME}` })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of the edit page").toEqual([]);
  });
}
