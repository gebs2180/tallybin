import { and, eq, ne, sql } from "drizzle-orm";
import { data, useFetcher } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { TextField } from "~/components/ledger";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { ownedBy } from "~/db/owned.server";
import { card, clientPurchase } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import { CARD_LABEL_HINT, CardLabel, LIMITS } from "~/lib/ledger";
import { listCards } from "~/lib/ledger.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/cards";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Cards · ${site.name}` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const mine = ownedBy(getApp(context).db, user.id);
  const [cards, uses] = await Promise.all([
    listCards(mine),
    mine
      .select(clientPurchase, { cardId: clientPurchase.cardId, purchases: sql<number>`count(*)` })
      .groupBy(clientPurchase.cardId),
  ]);
  const byCard = new Map(uses.map((row) => [row.cardId, Number(row.purchases)]));
  return { cards: cards.map((row) => ({ ...row, purchases: byCard.get(row.id) ?? 0 })) };
}

interface CardResult {
  cardId: string;
  ok: boolean;
  message: string;
}

export async function action({ request, context }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const form = await request.formData();
  const cardId = formText(form, "cardId");

  switch (formText(form, "intent")) {
    case "rename": {
      const parsed = CardLabel.safeParse(formText(form, "label"));
      if (!parsed.success) {
        return data<CardResult>(
          { cardId, ok: false, message: parsed.error.issues[0]?.message ?? "Check the card name." },
          { status: 400 },
        );
      }
      const clash = await mine
        .select(card, { id: card.id }, and(sql`lower(${card.label}) = lower(${parsed.data})`, ne(card.id, cardId)))
        .get();
      if (clash) {
        return data<CardResult>(
          { cardId, ok: false, message: "You already have a card with that name." },
          { status: 400 },
        );
      }
      await mine.update(card, { label: parsed.data }, eq(card.id, cardId));
      return { cardId, ok: true, message: "Saved." } satisfies CardResult;
    }
    case "delete": {
      // Purchases paid with it keep everything but the card (on delete set null).
      await mine.delete(card, eq(card.id, cardId));
      return { cardId, ok: true, message: "Deleted." } satisfies CardResult;
    }
    default:
      return data<CardResult>({ cardId, ok: false, message: "Unknown action." }, { status: 400 });
  }
}

type CardRow = Route.ComponentProps["loaderData"]["cards"][number];

export default function Cards({ loaderData }: Route.ComponentProps) {
  const { cards } = loaderData;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <p className="text-sm">
        <TextLink to="/dashboard">All clients</TextLink>
      </p>
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">Your cards</h1>
        <p className="text-muted-foreground">Cards are added when you name one on a purchase. {CARD_LABEL_HINT}</p>
      </header>
      {cards.length === 0 ? (
        <p className="text-muted-foreground">No cards yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {cards.map((row) => (
            <CardItem key={row.id} row={row} />
          ))}
        </ul>
      )}
    </div>
  );
}

function CardItem({ row }: { row: CardRow }) {
  const rename = useFetcher<typeof action>();
  const remove = useFetcher<typeof action>();
  const result = rename.data?.cardId === row.id ? rename.data : undefined;
  return (
    <li className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        Used on {row.purchases} {row.purchases === 1 ? "purchase" : "purchases"}
      </p>
      <rename.Form method="post" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <input type="hidden" name="intent" value="rename" />
        <input type="hidden" name="cardId" value={row.id} />
        <TextField
          id={`card-${row.id}`}
          name="label"
          label="Card name"
          defaultValue={row.label}
          required
          maxLength={LIMITS.cardLabel}
          autoComplete="off"
          error={result && !result.ok ? result.message : undefined}
          className="flex-1"
        />
        <Button type="submit" variant="outline" disabled={rename.state !== "idle"}>
          Rename
        </Button>
      </rename.Form>
      {result?.ok ? <FormAlert tone="success" title={result.message} /> : null}
      <details className="rounded-md">
        <summary className="cursor-pointer rounded-sm text-sm font-medium text-destructive">Delete this card</summary>
        <remove.Form method="post" className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="intent" value="delete" />
          <input type="hidden" name="cardId" value={row.id} />
          <p className="text-sm">
            {row.purchases === 0
              ? "No purchases use it."
              : `The ${row.purchases} ${row.purchases === 1 ? "purchase" : "purchases"} paid with it keep everything but the card's name.`}
          </p>
          <Button
            type="submit"
            variant="destructive"
            size="sm"
            className="self-start"
            aria-label={`Delete card ${row.label}`}
            disabled={remove.state !== "idle"}
          >
            Delete card
          </Button>
        </remove.Form>
      </details>
    </li>
  );
}
