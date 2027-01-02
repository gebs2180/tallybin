/**
 * After the day Bowerkeep becomes a paid app. Only in `paid`, where PAID_FROM was yesterday: everywhere else it is
 * empty, as it ships, and the other journeys run unchanged. Both accounts are seeded (e2e/harness/start.ts).
 */
import { download, expect, signIn, test } from "../fixtures.ts";
import { PAID_FROM, PAID_MEMBER, PAID_WITHOUT_YEAR } from "../harness/env.ts";

const words = (day: string, years = 0) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(date);
};

test("without a paid year: everything can be read and downloaded, and nothing added", async ({ page }) => {
  const limited = page.getByRole("alert").filter({ hasText: "You can’t add or change anything right now" });

  await test.step("sign in and see the client list", async () => {
    await signIn(page, PAID_WITHOUT_YEAR);
    await expect(page.getByRole("link", { name: "Maple Street" })).toBeVisible();
  });

  await test.step("try to add a client, and be told why not", async () => {
    await page.getByLabel("Client", { exact: true }).fill("Oak Lane");
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(page, "sent to the account page").toHaveURL(/\/account$/);
    await expect(limited).toContainText(`Bowerkeep became a paid app on ${words(PAID_FROM)}`);
    await expect(limited).toContainText("your account has no paid year");
  });

  await test.step("download the data: the client is there, the refused one isn't", async () => {
    const { text } = await download(page, "Download my data");
    expect(text).toContain("Maple Street");
    expect(text).not.toContain("Oak Lane");
  });

  await test.step("open the client: still readable", async () => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Maple Street" }).click();
    await expect(page.getByRole("heading", { name: "Maple Street", level: 1 })).toBeVisible();
  });

  await test.step("start logging a purchase: told before filling anything in", async () => {
    await page.getByRole("link", { name: "Log a purchase" }).first().click();
    await expect(limited).toBeVisible();
  });
});

test("a founding member goes on as before, and sees their dates", async ({ page }) => {
  await test.step("sign in and add a client", async () => {
    await signIn(page, PAID_MEMBER);
    await page.getByLabel("Client", { exact: true }).fill("Oak Lane");
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(page.getByRole("heading", { name: "Oak Lane", level: 1 })).toBeVisible();
  });

  await test.step("open the account page", async () => {
    await page.goto("/account");
    const year = page.getByRole("region", { name: "Your founding year" });
    await expect(year).toContainText(`${words(PAID_FROM)} to ${words(PAID_FROM, 1)}`);
    await expect(page.getByRole("alert"), "nothing says they can't").toHaveCount(0);
  });
});
