/** The confirmation link opened somewhere other than the browser that signed up. */
import { randomUUID } from "node:crypto";

import { expect, test } from "../fixtures.ts";
import { SEED_INVITE_CODE } from "../harness/env.ts";

test("confirm elsewhere: the emailed link, opened in another browser, asks for a password first", async ({
  page,
  mail,
}) => {
  const email = `two-browsers-${randomUUID().slice(0, 12)}@e2e.test`;
  const typedFirst = "the passphrase typed at sign-up";
  const chosen = "the passphrase chosen from the mail";

  await test.step("someone signs up", async () => {
    await page.goto(`/sign-up?invite=${SEED_INVITE_CODE}`);
    await page.getByLabel("Name").fill("Test Newcomer");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(typedFirst);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });

  await test.step("without that browser's cookies, the link opens a form for a password, not the account", async () => {
    await page.context().clearCookies();
    await page.goto(mail.linkIn(await mail.waitFor(email, /^Confirm your email for /)));
    await expect(page.getByRole("heading", { name: "Choose a password to finish" })).toBeVisible();
    await page.getByLabel("New password", { exact: true }).fill(chosen);
    await page.getByLabel("Repeat the new password").fill(chosen);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(page.getByText("Your email address is confirmed.")).toBeVisible();
  });

  const signIn = async (password: string) => {
    await page.goto("/sign-in");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
  };
  await test.step("only the password chosen there works, and the sample client is there once", async () => {
    await signIn(typedFirst);
    await expect(page.getByText("That email and password don't match an account.")).toBeVisible();
    await signIn(chosen);
    await expect(page).toHaveURL(/\/dashboard$/);
    const clients = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(clients).toHaveCount(1);
    await expect(clients).toContainText("The Parkers (sample)");
  });
});
