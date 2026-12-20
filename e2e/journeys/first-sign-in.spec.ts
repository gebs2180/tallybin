/** B1. Invite sign-up to the first sign-in, with the sample data. Also runs once at desktop width. */
import { randomUUID } from "node:crypto";

import { expect, test } from "../fixtures.ts";

test("first sign-in: an invitee signs up, confirms by email and lands on the sample client", async ({
  page,
  accounts,
  mail,
}) => {
  const label = `First sign-in ${randomUUID().slice(0, 8)}`;
  const invitee = {
    name: "Test Organizer",
    email: `organizer-${randomUUID().slice(0, 12)}@e2e.test`,
    password: "a long enough test passphrase",
  };
  let link = "";

  await test.step("the owner makes an invite link in Admin", async () => {
    await accounts.signInAsAdmin(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Admin" }).click();
    await page.getByLabel("Who it's for").fill(label);
    await page.getByRole("button", { name: "Make an invite link" }).click();
    await expect(page.getByText(`Invite link for ${label}`)).toBeVisible();
    link = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
    expect(link, "the invite link carries a 26-character code").toMatch(/\/sign-up\?invite=[a-z2-9]{26}$/);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("You're signed out.")).toBeVisible();
  });

  await test.step("the invitee signs up with the link and is told to check their email", async () => {
    await page.goto(link);
    await expect(page.getByLabel("Invite code"), "the link fills in the code").toHaveValue(/^[a-z2-9]{26}$/);
    await page.getByLabel("Name").fill(invitee.name);
    await page.getByLabel("Email").fill(invitee.email);
    await page.getByLabel("Password").fill(invitee.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  });

  await test.step("the emailed link opens “Clients”, signed in", async () => {
    await page.goto(mail.linkIn(await mail.waitFor(invitee.email, /^Confirm your email for /)));
    await expect(page, "the confirmation link ends on the client list").toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  });

  await test.step("the list shows the sample client, marked as sample, with its totals", async () => {
    await expect(page.getByText("Sample data. The Parkers are made up")).toBeVisible();
    const parkers = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
    await expect(parkers, "one client: the sample one").toHaveCount(1);
    await expect(parkers).toContainText("The Parkers (sample)");
    await expect(parkers.getByText("Sample", { exact: true }), "the Sample badge").toBeVisible();
    await expect(parkers).toContainText("Pantry + mudroom");
    await expect(parkers).toContainText("6 purchases · 2 to return · owes $140.91");
    await expect(page.getByRole("link", { name: /^2 items to return/ }), "the return summary").toBeVisible();
  });

  await test.step("the sample client's page adds up: $265.84 bought, $100.93 to return, $140.91 owed", async () => {
    await page.getByRole("link", { name: /The Parkers \(sample\)/ }).click();
    await expect(page.getByRole("heading", { name: "The Parkers (sample) · Pantry + mudroom" })).toBeVisible();
    await expect(page.getByText("6 purchases · 2 to return · 1 undecided")).toBeVisible();
    const dayGroups = page.getByRole("heading", { name: /^Bought / });
    await expect(dayGroups, "one day of purchases").toHaveCount(1);
    await expect(dayGroups, "the day's total").toContainText("$265.84");
    const toReturn = page.getByRole("region", { name: "Still to return" });
    await expect(toReturn.getByText("2 items · $100.93")).toBeVisible();
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await expect(owes.getByText("$140.91", { exact: true })).toBeVisible();
    await expect(owes.getByText("3 items kept")).toBeVisible();
  });

  await test.step("the early-access notice is on the page", async () => {
    await expect(page.getByRole("complementary", { name: "Early access" })).toContainText("Free early access.");
  });

  await test.step("a welcome email follows, to the same address", async () => {
    const welcome = await mail.waitFor(invitee.email, /^Welcome to /);
    expect(mail.linkIn(welcome), "the welcome email links to the client list").toMatch(/\/dashboard$/);
  });
});
