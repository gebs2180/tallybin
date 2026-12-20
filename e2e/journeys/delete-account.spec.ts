/**
 * B8. Delete the account: asks for the password; the user and every row of theirs is gone. That last fact shows in
 * no page, so it is read from the local database (e2e/harness/db.ts).
 */
import { expect, test } from "../fixtures.ts";
import { queryDb } from "../harness/db.ts";
import { seedMapleStreet } from "../ledger.ts";

test("delete account: needs the password, and removes the user with their clients, cards and purchases", async ({
  page,
  accounts,
  app,
}) => {
  const account = await accounts.createSignedIn({ name: "Test Leaver" });
  await seedMapleStreet(page);
  const [user] = queryDb<{ id: string }>(app, `select id from user where email = '${account.email}'`);
  const userId = user?.id ?? "";
  /** How many rows the user has, in one read: the user row itself, clients, cards and purchases. */
  const rowsLeft = () =>
    queryDb(
      app,
      `select (select count(*) from user where id = '${userId}') as users,
              (select count(*) from client where user_id = '${userId}') as clients,
              (select count(*) from card where user_id = '${userId}') as cards,
              (select count(*) from client_purchase where user_id = '${userId}') as purchases`,
    )[0];

  await test.step("setup: the account has a client, a card and three purchases in the database", () => {
    expect(userId, "the user's id").not.toBe("");
    expect(rowsLeft()).toEqual({ users: 1, clients: 1, cards: 1, purchases: 3 });
  });

  await test.step("a wrong password is refused and the account stays", async () => {
    await page.goto("/account");
    await page.getByLabel("Your password").fill("not the right password at all");
    await page.getByRole("button", { name: "Delete my account" }).click();
    await expect(
      page.getByText("That password isn't right."),
      "a wrong password is named as the problem",
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your account", exact: true }), "still signed in").toBeVisible();
  });

  await test.step("the right password deletes the account and says so", async () => {
    await page.getByLabel("Your password").fill(account.password);
    await page.getByRole("button", { name: "Delete my account" }).click();
    await expect(page, "deleting ends on the sign-in page").toHaveURL(/\/sign-in\?notice=account-deleted$/);
    await expect(page.getByText("Your account and everything in it are deleted.")).toBeVisible();
  });

  await test.step("the deleted account can't sign in", async () => {
    await page.getByLabel("Email").fill(account.email);
    await page.getByLabel("Password").fill(account.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
  });

  await test.step("in the database: no user, and no client, card or purchase of theirs", () => {
    expect(rowsLeft(), "rows left for the deleted user").toEqual({ users: 0, clients: 0, cards: 0, purchases: 0 });
  });
});
