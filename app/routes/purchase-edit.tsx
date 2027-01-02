import { eq } from "drizzle-orm";
import { data, Form, redirect, useNavigation } from "react-router";

import { PurchaseForm, type PurchaseFormResult } from "~/components/purchase-form";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { ownedBy } from "~/db/owned.server";
import { client, clientPurchase } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import { centsToInput, fieldErrors } from "~/lib/ledger";
import { findPurchase, listCards, listStores, readPurchaseForm, updatePurchase, utcToday } from "~/lib/ledger.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/purchase-edit";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.purchase.item ?? "Purchase"} · ${site.name}` }];
}

export async function loader({ request, context, params }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const mine = ownedBy(getApp(context).db, user.id);
  const found = await findPurchase(mine, params.purchaseId);
  if (!found) throw data(null, { status: 404 });
  const [cards, stores, clients] = await Promise.all([
    listCards(mine),
    listStores(mine),
    mine
      .select(client, { id: client.id, label: client.label, project: client.project })
      .orderBy(client.label, client.project),
  ]);
  return {
    purchase: found,
    // With the project: one client can be on the list once per project, under the same label.
    clients: clients.map((row) => ({
      id: row.id,
      label: row.label,
      name: row.project ? `${row.label} · ${row.project}` : row.label,
    })),
    cards: cards.map((row) => row.label),
    stores,
    today: utcToday(),
  };
}

export async function action({ request, context, params }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const found = await findPurchase(mine, params.purchaseId);
  if (!found) throw data(null, { status: 404 });
  const form = await request.formData();

  if (formText(form, "intent") === "delete") {
    await mine.delete(clientPurchase, eq(clientPurchase.id, found.id));
    throw redirect(`/clients/${found.clientId}`, 303);
  }

  const parsed = readPurchaseForm(form);
  if (!parsed.success) {
    return data<PurchaseFormResult>(
      { ok: false, message: "Check the highlighted fields.", errors: fieldErrors(parsed.error) },
      { status: 400 },
    );
  }
  const clientId = formText(form, "clientId") || found.clientId;
  // updatePurchase checks the purchase and the target client are both the caller's own.
  if (!(await updatePurchase(mine, found.id, clientId, parsed.data))) {
    return data<PurchaseFormResult>(
      { ok: false, message: "Choose one of your clients.", errors: { clientId: "Choose one of your clients." } },
      { status: 400 },
    );
  }
  throw redirect(`/clients/${clientId}`, 303);
}

export default function EditPurchase({ loaderData, actionData }: Route.ComponentProps) {
  const { purchase, clients, cards, stores, today } = loaderData;
  const navigation = useNavigation();
  const owner = clients.find((row) => row.id === purchase.clientId);
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <p className="text-sm wrap-anywhere">
        <TextLink to={`/clients/${purchase.clientId}`}>Back to {owner?.label ?? "the client"}</TextLink>
      </p>
      <h1 className="text-3xl font-semibold tracking-tight break-words">Edit {purchase.item}</h1>
      <PurchaseForm
        mode="edit"
        initial={{
          clientId: purchase.clientId,
          item: purchase.item,
          store: purchase.store,
          cost: centsToInput(purchase.costCents),
          card: purchase.card ?? "",
          boughtOn: purchase.boughtOn,
          status: purchase.status,
          returnBy: purchase.returnBy ?? "",
          returnedOn: purchase.returnedOn ?? "",
        }}
        serverToday={today}
        cards={cards}
        stores={stores}
        result={actionData}
        clients={clients.map((row) => ({ id: row.id, label: row.name }))}
      />
      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer rounded-sm font-medium text-destructive">Delete this purchase</summary>
        <Form method="post" className="mt-4 flex flex-col gap-3">
          <p className="text-sm">This removes {purchase.item} from the ledger. It can't be undone.</p>
          <Button
            type="submit"
            name="intent"
            value="delete"
            variant="destructive"
            className="self-start"
            disabled={navigation.state !== "idle"}
          >
            Delete purchase
          </Button>
        </Form>
      </details>
    </div>
  );
}
