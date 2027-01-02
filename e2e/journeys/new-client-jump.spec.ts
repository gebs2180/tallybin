/** On a phone the new-client form comes after the whole client list, so a link at the top jumps to it. */
import { expect, test } from "../fixtures.ts";
import { addClient } from "../ledger.ts";

test("new client on a phone: the link at the top goes to the form, which keeps what was typed", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();
  for (const label of ["Maple Street", "Oak Lane", "Birch Road", "Cedar Court", "Elm Drive", "Ash Way", "Pine Hill"]) {
    await addClient(page, label);
  }
  await page.goto("/dashboard");
  const field = page.getByRole("region", { name: "New client" }).getByLabel("Client");
  const jump = page.getByRole("link", { name: "New client", exact: true });

  await test.step("the form starts off the screen, and the link puts the cursor in it", async () => {
    await expect(jump).toBeInViewport();
    await expect(field).not.toBeInViewport();
    await jump.click();
    await expect(field).toBeInViewport();
    await expect(field).toBeFocused();
  });

  await test.step("clearing the sample data keeps what was typed", async () => {
    await field.fill("The Garcias");
    await page.getByRole("button", { name: "Clear sample data" }).click();
    await expect(page.getByText("Sample data cleared.")).toBeVisible();
    await expect(field).toHaveValue("The Garcias");
  });

  await test.step("the client is added", async () => {
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(page.getByRole("heading", { name: "The Garcias" })).toBeVisible();
  });

  await test.step("on a computer, where the form is beside the list, there is no link", async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/dashboard");
    await expect(field).toBeInViewport();
    await expect(jump).toBeHidden();
  });
});
