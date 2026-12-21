/* global document, NodeFilter, window */
/**
 * Walks the real app with invented data and saves what it shows: out/screens/<name>.png, and in screens.json each
 * picture's size and where the parts the video points at are, in page pixels.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { expect, test } from "../e2e/fixtures.ts";
import { addClient, addDays, clearSample, logPurchase, shownDay, today } from "../e2e/ledger.ts";

const OUT = fileURLToPath(new URL("./out/screens/", import.meta.url));

/** Runs in the page: the box of an element, or of the words inside it. */
function boxOf(element, words) {
  let target = element;
  if (words) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const at = walker.currentNode.data.indexOf(words);
      if (at < 0) continue;
      target = document.createRange();
      target.setStart(walker.currentNode, at);
      target.setEnd(walker.currentNode, at + words.length);
      break;
    }
    if (target === element) throw new Error(`"${words}" is not on the page`);
  }
  const box = target.getBoundingClientRect();
  return { x: box.x + window.scrollX, y: box.y + window.scrollY, w: box.width, h: box.height };
}

/** The purchase the video logs through the form. */
const LOGGED = { item: "6 clear pantry bins", cost: "89.94", store: "Home goods store", card: "Work card" };

test("capture", async ({ page, context, accounts }) => {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const shots = {};

  async function shoot(on, name, parts = {}) {
    const boxes = {};
    for (const [part, locator] of Object.entries(parts)) {
      // [locator, words] is the box around those words only.
      const [element, words] = Array.isArray(locator) ? locator : [locator, null];
      boxes[part] = await element.evaluate(boxOf, words);
    }
    await on.screenshot({ path: `${OUT}${name}.png`, fullPage: true, animations: "disabled" });
    const size = await on.evaluate(() => ({
      w: document.documentElement.clientWidth,
      h: document.documentElement.scrollHeight,
    }));
    shots[name] = { ...size, boxes };
  }

  await accounts.createSignedIn({ name: "Demo Organizer" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await clearSample(page);
  const returnBy = addDays(today(), 14);
  const parkers = await addClient(page, "The Parkers", "Pantry");
  const lakeview = await addClient(page, "Lakeview condo", "Hall closet");

  // The client list: empty, then with one client's purchases, then with both clients'.
  await page.setViewportSize({ width: 640, height: 900 });
  const clients = page.getByRole("list", { name: "Active clients" }).getByRole("listitem");
  async function shootClients(step) {
    await page.goto("/dashboard");
    await shoot(page, `clients-${step}`, {
      parkers: clients.filter({ hasText: "The Parkers" }),
      lakeview: clients.filter({ hasText: "Lakeview condo" }),
    });
  }
  await shootClients(0);
  const undecided = { status: "undecided", card: "Work card" };
  await logPurchase(page, lakeview, { ...undecided, item: "12 slim hangers", cost: "14.50", store: "Big-box store" });
  await logPurchase(page, lakeview, {
    item: "3 shoe racks",
    cost: "44.97",
    store: "Furniture store",
    card: "Work card",
    status: "to_return",
    returnBy: addDays(today(), 18),
  });
  await shootClients(1);
  await logPurchase(page, parkers, { ...undecided, item: "Label tape, 2 rolls", cost: "18.99", store: "Online order" });
  await logPurchase(page, parkers, {
    ...undecided,
    item: "4 wire baskets",
    cost: "55.96",
    store: "Discount home store",
    card: "Backup card",
    returnBy,
  });
  await logPurchase(page, parkers, {
    ...undecided,
    item: "2 turntables, 11 in",
    cost: "31.98",
    store: "Big-box store",
  });
  await shootClients(2);

  // The form, one picture per typed character.
  await page.setViewportSize({ width: 480, height: 900 });
  await page.goto(parkers);
  await page.getByRole("link", { name: "Log a purchase" }).click();
  const fields = {
    item: page.getByLabel("Item"),
    cost: page.getByLabel("Cost, tax included ($)"),
    store: page.getByLabel("Store (optional)"),
    card: page.getByLabel("Card (optional)"),
  };
  const save = page.getByRole("button", { name: "Save purchase" });
  await expect(save).toBeVisible();
  const formParts = { heading: page.getByRole("heading", { level: 1 }), ...fields, save };
  await shoot(page, "form-0", formParts);
  const typed = [];
  for (const [field, locator] of Object.entries(fields)) {
    await locator.click();
    for (const character of LOGGED[field]) {
      await locator.press(character === " " ? "Space" : character);
      typed.push(field);
      await shoot(page, `form-${typed.length}`, formParts);
    }
    await expect(locator).toHaveValue(LOGGED[field]);
  }
  const day = page.getByLabel("Return by (optional)");
  await day.fill(returnBy);
  await day.blur();
  await shoot(page, "form-dated", { ...formParts, day });
  await save.click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("The Parkers");

  // The client's page after each status change: wide for the list, narrow for the "owes" card.
  const narrow = await context.newPage();
  await narrow.setViewportSize({ width: 400, height: 900 });
  await page.setViewportSize({ width: 640, height: 900 });
  const items = [LOGGED.item, "2 turntables, 11 in", "4 wire baskets", "Label tape, 2 rolls"];
  const statuses = ["Kept", "Kept", "To return", "Kept"];
  const owes = narrow.getByRole("region", { name: "Client owes you for product" });
  async function shootClient(step) {
    const parts = { heading: page.getByRole("heading", { level: 1 }) };
    for (const [i, item] of items.entries()) {
      parts[`row${i}`] = page.getByRole("listitem").filter({ has: page.getByLabel(`Status of ${item}`) });
      parts[`status${i}`] = page.getByLabel(`Status of ${item}`);
    }
    await shoot(page, `client-${step}`, parts);
    await narrow.goto(parkers);
    await shoot(narrow, `owes-${step}`, { card: owes });
  }
  await shootClient(0);
  for (const [i, item] of items.entries()) {
    const picker = page.getByLabel(`Status of ${item}`);
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && response.ok());
    await picker.selectOption({ label: statuses[i] });
    await saved;
    await picker.blur();
    await expect(page.getByText(`${item}: ${statuses[i]}`)).toBeAttached();
    await shootClient(i + 1);
  }

  // Copy for invoice, and what it put on the clipboard.
  const copy = narrow.getByRole("button", { name: "Copy for invoice" });
  await shoot(narrow, "owes-4", { card: owes, copy });
  await narrow.bringToFront();
  await copy.click();
  await expect(narrow.getByText("Copied. Paste it into your invoice.")).toBeVisible();
  const invoice = await narrow.evaluate(() => navigator.clipboard.readText());
  await narrow.mouse.move(0, 0);
  await shoot(narrow, "owes-copied", { card: owes, copy });

  // Every client's returns.
  await page.bringToFront();
  await page.goto("/to-return");
  const returns = page.getByRole("list", { name: "Items to return" }).getByRole("listitem");
  await expect(returns).toHaveCount(2);
  const dayOf = async (row) => {
    const line = row.getByText(/^Return by /);
    return [line, await line.innerText()];
  };
  await shoot(page, "returns", {
    heading: page.getByRole("heading", { level: 1 }),
    row0: returns.nth(0),
    row1: returns.nth(1),
    client0: [returns.nth(0), "The Parkers"],
    client1: [returns.nth(1), "Lakeview condo"],
    store0: [returns.nth(0), "Discount home store"],
    store1: [returns.nth(1), "Furniture store"],
    card0: [returns.nth(0), "Backup card"],
    card1: [returns.nth(1), "Work card"],
    day0: await dayOf(returns.nth(0)),
    day1: await dayOf(returns.nth(1)),
  });

  writeFileSync(
    `${OUT}screens.json`,
    JSON.stringify({ shots, typed, logged: LOGGED, returnBy: shownDay(returnBy), invoice }, null, 2),
  );
});
