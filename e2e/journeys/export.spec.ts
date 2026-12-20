/** B7. The account's CSV export, with the ledger's rows, and nothing about anyone else. */
import { download, expect, exportSection, test } from "../fixtures.ts";
import { MAPLE, seedMapleStreet } from "../ledger.ts";

test("export: the file holds the user's clients, cards and purchases, no secrets, and nobody else's rows", async ({
  page,
  context,
  accounts,
}) => {
  const first = await accounts.createSignedIn({ name: "Test Exporter" });
  await seedMapleStreet(page);

  await test.step("“Download my data” gives my-data-<today>.csv with the account and the ledger", async () => {
    await page.goto("/dashboard");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Account" }).click();
    const before = new Date().toISOString().slice(0, 10);
    const { filename, text } = await download(page, "Download my data");
    const after = new Date().toISOString().slice(0, 10);
    expect([`my-data-${before}.csv`, `my-data-${after}.csv`], "the file is named for today (UTC)").toContain(filename);

    expect(exportSection(text, "account")).toEqual([
      expect.objectContaining({ email: first.email, name: "Test Exporter" }),
    ]);
    expect(
      exportSection(text, "client").map((row) => [row.label, row.project]),
      "the export's client rows",
    ).toEqual([[MAPLE.client, MAPLE.project]]);
    expect(
      exportSection(text, "card").map((row) => row.label),
      "the export's card rows",
    ).toEqual([MAPLE.card]);

    const purchases = exportSection(text, "client_purchase");
    const cents = Object.fromEntries(purchases.map((row) => [row.item ?? "", row.cost_cents] as const));
    expect(cents, "each purchase's cost, in cents").toEqual({
      "Shelf liner": "4250",
      "Drawer bins": "1825",
      "Wall hooks": "705",
    });
    const total = purchases.reduce((sum, row) => sum + Number(row.cost_cents), 0);
    expect(total, "the costs add up to the client page's $67.80").toBe(6780);
    const statuses = Object.fromEntries(purchases.map((row) => [row.item ?? "", row.status] as const));
    expect(statuses, "each purchase's status").toEqual({
      "Shelf liner": "kept",
      "Drawer bins": "to_return",
      "Wall hooks": "kept",
    });

    // Never the password hash or a session token.
    const signIns = exportSection(text, "sign_in_methods");
    const sessions = exportSection(text, "sessions");
    expect(signIns.length, "the export lists how the user signs in").toBeGreaterThan(0);
    expect(sessions.length, "the export lists the user's sessions").toBeGreaterThan(0);
    expect(Object.keys(signIns[0] ?? {})).not.toContain("password");
    expect(Object.keys(sessions[0] ?? {})).not.toContain("token");
    const session = (await context.cookies()).find((cookie) => cookie.name.endsWith("session_token"));
    const token = decodeURIComponent(session?.value ?? "").split(".")[0] ?? "";
    expect(token.length, "the browser holds a session token to look for").toBeGreaterThan(10);
    expect(text, "the export never contains the session token").not.toContain(token);
  });

  await test.step("another user's export has none of the first user's rows", async () => {
    const second = await accounts.createSignedIn({ name: "Test Other" });
    await page.goto("/account");
    await expect(page.getByText(second.email), "now signed in as the second user").toBeVisible();
    const { text } = await download(page, "Download my data");
    expect(exportSection(text, "account")).toEqual([expect.objectContaining({ email: second.email })]);
    expect(text, "nothing of the first user's account").not.toContain(first.email);
    expect(text, "nothing of the first user's client").not.toContain(MAPLE.client);
    expect(text, "nothing of the first user's purchases").not.toContain("Shelf liner");
    expect(
      exportSection(text, "client").map((row) => row.label),
      "only the second user's own (sample) client",
    ).toEqual(["The Parkers (sample)"]);
  });
});
