import { and, eq } from "drizzle-orm";
import { Link, useFetcher } from "react-router";

import { LocalTodayInput, useLocalToday } from "~/components/ledger";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { ownedBy } from "~/db/owned.server";
import { clientPurchase } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import { formatCents, formatDay } from "~/lib/ledger";
import { listToReturn, localToday, utcToday } from "~/lib/ledger.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/to-return";

export function meta(_: Route.MetaArgs) {
  return [{ title: `To return · ${site.name}` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const rows = await listToReturn(ownedBy(getApp(context).db, user.id));
  return { rows, today: utcToday() };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const form = await request.formData();
  if (formText(form, "intent") !== "returned") return { ok: false };
  await mine.update(
    clientPurchase,
    { status: "returned", returnedOn: localToday(formText(form, "today")) },
    and(eq(clientPurchase.id, formText(form, "purchaseId")), eq(clientPurchase.status, "to_return")),
  );
  return { ok: true };
}

type Row = Route.ComponentProps["loaderData"]["rows"][number];

export default function ToReturn({ loaderData }: Route.ComponentProps) {
  const { rows, today: serverToday } = loaderData;
  const today = useLocalToday(serverToday);
  const total = rows.reduce((sum, row) => sum + row.costCents, 0);

  return (
    <div className="flex flex-col gap-6 py-8 sm:py-12">
      <p className="text-sm">
        <TextLink to="/dashboard">All clients</TextLink>
      </p>
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">To return</h1>
        <p className="text-muted-foreground">
          {rows.length === 0
            ? "Nothing to return across your clients."
            : `${rows.length} ${rows.length === 1 ? "item" : "items"} · ${formatCents(total)}, soonest return-by day first.`}
        </p>
      </header>
      {rows.length > 0 ? (
        <ul
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
          aria-label="Items to return"
        >
          {rows.map((row) => (
            <ReturnRow key={row.id} row={row} today={today} serverToday={serverToday} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ReturnRow({ row, today, serverToday }: { row: Row; today: string; serverToday: string }) {
  const fetcher = useFetcher<typeof action>();
  const overdue = row.returnBy !== null && row.returnBy < today;
  return (
    <li
      className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      hidden={fetcher.state !== "idle"}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-3">
          <Link
            to={`/purchases/${row.id}`}
            className="rounded-sm font-medium wrap-anywhere underline-offset-4 hover:underline"
          >
            {row.item}
          </Link>
          <span className="shrink-0 tabular-nums">{formatCents(row.costCents)}</span>
        </div>
        <p className="text-sm wrap-anywhere text-muted-foreground">
          <Link to={`/clients/${row.clientId}`} className="rounded-sm underline underline-offset-4">
            {row.client}
          </Link>
          {[row.store, row.card].filter(Boolean).map((part) => ` · ${part}`)}
        </p>
        <p className={overdue ? "text-sm font-medium text-destructive" : "text-sm"}>
          {row.returnBy ? `${overdue ? "Was due" : "Return by"} ${formatDay(row.returnBy, today)}` : "No return-by day"}
        </p>
      </div>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="returned" />
        <input type="hidden" name="purchaseId" value={row.id} />
        <LocalTodayInput fallback={serverToday} />
        <Button type="submit" variant="outline" size="sm" aria-label={`Mark ${row.item} as returned`}>
          Mark returned
        </Button>
      </fetcher.Form>
    </li>
  );
}
