/**
 * Worst-case data: the main screens filled with hard but plausible values (e2e/harness/worst-case.ts, from
 * docs/worst-case-values.md), with the client list and a client's purchases looked at empty, with one row and with
 * many. Nothing may stick out of the window or be cut off, every row shows its text, and the export gives every value
 * back unchanged.
 */
import { download, expect, exportSection, test } from "../fixtures.ts";
import { findOverflow, LONG_NAME, longEmail, WORST_CASE_TEXTS } from "../harness/worst-case.ts";
import { addClient, addDays, clearSample, logPurchase, today, type PurchaseSeed } from "../ledger.ts";

/** The limits in app/lib/ledger.ts (LIMITS): only values that fit are typed in. */
const CLIENT_LABELS = WORST_CASE_TEXTS.filter((text) => text.length <= 60);
const LONG_PROJECT = "Customer Experience and Platform Reliability Engineering";
const LONG_STORE = "Benachrichtigungseinstellungen verwalten";
const LONG_CARD = "Zoë Łukasiewicz-Øvergård ··4821";
/** The first purchase: longer than any value in the list, and not one of them, so its name is unique on the page. */
const LONG_ITEM = "Stackable shelving for the Customer Experience and Platform Reliability Engineering storeroom";
const STATUSES: PurchaseSeed["status"][] = ["kept", "to_return", "undecided"];

test("worst case: long, right-to-left and emoji values fit every main screen and come back unchanged", async ({
  page,
  accounts,
}) => {
  test.setTimeout(120_000);
  const account = await accounts.createSignedIn({ name: LONG_NAME, email: longEmail() });
  const main = page.getByRole("main");
  const clients: string[] = [];
  const items: string[] = [];
  let clientPath = "";

  await test.step("the client list fits the window with no clients", async () => {
    await clearSample(page);
    await page.goto("/dashboard");
    await expect(page.getByText("No clients yet.", { exact: false })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of the empty client list").toEqual([]);
  });

  await test.step("the client list fits with one long-named client", async () => {
    clientPath = await addClient(page, LONG_NAME, LONG_PROJECT);
    clients.push(LONG_NAME);
    await page.goto("/dashboard");
    await expect(main.getByText(LONG_NAME, { exact: true }).first()).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out with one client").toEqual([]);
  });

  await test.step("the client page fits with no purchases, then with one at the largest cost", async () => {
    await page.goto(clientPath);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(LONG_NAME);
    await expect(page.getByText("Nothing logged yet.", { exact: false })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of a client page with no purchases").toEqual([]);

    const item = LONG_ITEM;
    await logPurchase(page, clientPath, {
      item,
      cost: "100000.00",
      status: "kept",
      store: LONG_STORE,
      card: LONG_CARD,
    });
    items.push(item);
    await page.goto(clientPath);
    await expect(page.getByRole("link", { name: `Edit ${item}`, exact: true })).toBeVisible();
    await expect(main.getByText("$100,000.00").first()).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of a client page with one purchase").toEqual([]);
  });

  await test.step("with many purchases every worst-case item shows in full and nothing sticks out", async () => {
    const returnBy = addDays(today(), 7);
    for (const [index, item] of WORST_CASE_TEXTS.entries()) {
      const status = STATUSES[index % STATUSES.length] ?? "kept";
      const cost = index === 0 ? "0" : `${index}.05`;
      await logPurchase(page, clientPath, {
        item,
        cost,
        status,
        store: LONG_STORE,
        card: LONG_CARD,
        returnBy: status === "to_return" ? returnBy : "",
      });
      items.push(item);
    }
    await page.goto(clientPath);
    for (const item of WORST_CASE_TEXTS) {
      await expect(
        page.getByRole("link", { name: `Edit ${item}`, exact: true }),
        `the purchase "${item}" shows`,
      ).toBeVisible();
    }
    expect.soft(await findOverflow(page), "what sticks out of a client page with many purchases").toEqual([]);
  });

  await test.step("the client list fits with many clients, each named in full", async () => {
    for (const label of CLIENT_LABELS) {
      await addClient(page, label, LONG_PROJECT);
      clients.push(label);
    }
    await page.goto("/dashboard");
    for (const label of CLIENT_LABELS) {
      await expect(main.getByText(label, { exact: true }).first(), `the client "${label}" shows`).toBeVisible();
    }
    expect.soft(await findOverflow(page), "what sticks out of the client list with many clients").toEqual([]);
  });

  await test.step("a purchase's edit page, To return, Your cards and the account page fit the window", async () => {
    await page.goto(clientPath);
    await page.getByRole("link", { name: `Edit ${LONG_ITEM}` }).click();
    await expect(page.getByLabel("Item")).toHaveValue(LONG_ITEM);
    expect.soft(await findOverflow(page), "what sticks out of the purchase edit page").toEqual([]);

    await page.goto("/to-return");
    await expect(page.getByRole("list", { name: "Items to return" })).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of To return").toEqual([]);

    await page.goto("/cards");
    await expect(page.getByLabel("Card name"), "the card's name, in its rename field").toHaveValue(LONG_CARD);
    expect.soft(await findOverflow(page), "what sticks out of Your cards").toEqual([]);

    await page.goto("/account");
    await expect(page.getByText(account.email).first()).toBeVisible();
    expect.soft(await findOverflow(page), "what sticks out of the account page").toEqual([]);
  });

  await test.step("the export gives back the name, the address, every client and every item unchanged", async () => {
    const { text } = await download(page, "Download my data");
    expect(exportSection(text, "account")).toEqual([
      expect.objectContaining({ name: LONG_NAME, email: account.email }),
    ]);
    expect(
      exportSection(text, "client")
        .map((row) => row.label)
        .sort(),
      "every client, exactly as typed",
    ).toEqual([...clients].sort());
    expect(
      exportSection(text, "client_purchase")
        .map((row) => row.item)
        .sort(),
      "every item, exactly as typed",
    ).toEqual([...items].sort());
    expect(
      exportSection(text, "card").map((row) => row.label),
      "the card's name, exactly as typed",
    ).toEqual([LONG_CARD]);
  });
});
