/** B5 and B6. A card's name never holds a card number; deleting a card asks first and keeps its purchases. */
import { expect, test } from "../fixtures.ts";
import { addClient, clearSample, MAPLE, seedMapleStreet, shownDay, today } from "../ledger.ts";

const REFUSED = "Use at most four digits in a row, such as “Visa ··4821”. Never the card number.";

test("cards: a card number is refused as a card name, on a purchase and on a rename", async ({ page, accounts }) => {
  await accounts.createSignedIn();
  await clearSample(page);
  const clientPath = await addClient(page, "Oak Avenue");

  await test.step("a purchase with a card number in the card field is refused; nothing is saved", async () => {
    await page.goto(`${clientPath}/purchases/new`);
    await page.getByLabel("Item").fill("Label maker");
    await page.getByLabel("Cost, tax included ($)").fill("29.99");
    await page.getByLabel("Card (optional)").fill("4111 1111 1111 1111");
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByText("Check the highlighted fields.")).toBeVisible();
    await expect(page.getByText(REFUSED)).toBeVisible();
    await page.goto(clientPath);
    await expect(page.getByText("0 purchases · 0 to return"), "no purchase was saved").toBeVisible();
    await page.goto("/cards");
    await expect(page.getByText("No cards yet."), "no card was saved").toBeVisible();
  });

  await test.step("a name with four digits, “Visa ··4821”, is accepted", async () => {
    await page.goto(`${clientPath}/purchases/new`);
    await page.getByLabel("Item").fill("Label maker");
    await page.getByLabel("Cost, tax included ($)").fill("29.99");
    await page.getByLabel("Card (optional)").fill("Visa ··4821");
    await page.getByRole("button", { name: "Save purchase" }).click();
    await expect(page.getByText("1 purchase · 0 to return")).toBeVisible();
    await expect(page.getByText("Visa ··4821"), "the purchase shows the card's name").toBeVisible();
  });

  await test.step("renaming the card to a card number is refused; the name stays", async () => {
    await page.goto("/cards");
    await page.getByLabel("Card name").fill("4111-1111-1111-1111");
    await page.getByRole("button", { name: "Rename" }).click();
    await expect(page.getByText(REFUSED)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Card name"), "the saved name is unchanged").toHaveValue("Visa ··4821");
  });
});

test("cards: deleting a card asks first, and its purchases keep everything but the card's name", async ({
  page,
  accounts,
}) => {
  await accounts.createSignedIn();
  const { clientPath } = await seedMapleStreet(page);
  const deleteCard = page.getByRole("button", { name: `Delete card ${MAPLE.card}` });

  await test.step("the card is used on 3 purchases, and “Delete card” is out of sight", async () => {
    await page.goto(clientPath);
    await expect(page.getByText(MAPLE.card).first(), "the purchases name the card").toBeVisible();
    await page.goto("/cards");
    await expect(page.getByText("Used on 3 purchases")).toBeVisible();
    await expect(deleteCard, "no delete button until the user asks for it").toBeHidden();
  });

  await test.step("“Delete this card” says what happens to the purchases", async () => {
    await page.getByText("Delete this card").click();
    await expect(page.getByText("The 3 purchases paid with it keep everything but the card's name.")).toBeVisible();
    await expect(deleteCard).toBeVisible();
  });

  await test.step("“Delete card” removes the card", async () => {
    await deleteCard.click();
    await expect(page.getByText("No cards yet.")).toBeVisible();
  });

  await test.step("the client's purchases and totals are unchanged, without the card's name", async () => {
    await page.goto(clientPath);
    await expect(page.getByText("3 purchases · 1 to return")).toBeVisible();
    await expect(page.getByRole("heading", { name: `Bought ${shownDay(today())} · $67.80` })).toBeVisible();
    await expect(page.getByRole("region", { name: "Still to return" }).getByText("1 item · $18.25")).toBeVisible();
    const owes = page.getByRole("region", { name: "Client owes you for product" });
    await expect(owes.getByText("$49.55", { exact: true })).toBeVisible();
    await expect(page.getByText(MAPLE.card), "the card's name is gone from the purchases").toHaveCount(0);
    await expect(page.getByText(MAPLE.store).first(), "the store is still there").toBeVisible();
  });
});
