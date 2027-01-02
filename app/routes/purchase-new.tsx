import { data, redirect } from "react-router";

import { PurchaseForm, type PurchaseFormResult } from "~/components/purchase-form";
import { TextLink } from "~/components/text-link";
import { ownedBy } from "~/db/owned.server";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import { fieldErrors } from "~/lib/ledger";
import { addPurchase, findClient, listCards, listStores, readPurchaseForm, utcToday } from "~/lib/ledger.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/purchase-new";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `Log a purchase for ${loaderData?.client.label ?? "a client"} · ${site.name}` }];
}

export async function loader({ request, context, params }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  // Before the form is filled in, not after.
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const found = await findClient(mine, params.clientId);
  if (!found) throw data(null, { status: 404 });
  const [cards, stores] = await Promise.all([listCards(mine), listStores(mine)]);
  return {
    client: { id: found.id, label: found.label },
    cards: cards.map((row) => row.label),
    stores,
    today: utcToday(),
  };
}

export async function action({ request, context, params }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const form = await request.formData();
  const parsed = readPurchaseForm(form);
  if (!parsed.success) {
    return data<PurchaseFormResult>(
      { ok: false, message: "Check the highlighted fields.", errors: fieldErrors(parsed.error) },
      { status: 400 },
    );
  }
  // addPurchase checks the client is the caller's own before writing.
  if (!(await addPurchase(mine, params.clientId, parsed.data))) throw data(null, { status: 404 });
  if (formText(form, "intent") === "save-another") {
    return {
      ok: true,
      message: `Saved ${parsed.data.item}. Log the next one.`,
      errors: {},
      savedAnother: Date.now(),
    } satisfies PurchaseFormResult;
  }
  throw redirect(`/clients/${params.clientId}`, 303);
}

export default function NewPurchase({ loaderData, actionData }: Route.ComponentProps) {
  const { client, cards, stores, today } = loaderData;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <p className="text-sm wrap-anywhere">
        <TextLink to={`/clients/${client.id}`}>Back to {client.label}</TextLink>
      </p>
      <h1 className="text-3xl font-semibold tracking-tight break-words">Log a purchase for {client.label}</h1>
      <PurchaseForm
        mode="new"
        initial={{
          item: "",
          store: "",
          cost: "",
          card: "",
          boughtOn: today,
          status: "undecided",
          returnBy: "",
          returnedOn: "",
        }}
        serverToday={today}
        cards={cards}
        stores={stores}
        result={actionData}
      />
    </div>
  );
}
