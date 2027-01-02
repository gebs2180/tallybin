import { eq } from "drizzle-orm";
import { useState } from "react";
import { data, Link, redirect, useFetcher } from "react-router";
import { z } from "zod";

import { FormAlert } from "~/components/form-alert";
import { SampleNotice } from "~/components/sample-notice";
import { LocalTodayInput, TextField, useLocalToday } from "~/components/ledger";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Textarea } from "~/components/ui/textarea";
import { ownedBy } from "~/db/owned.server";
import { client, CLIENT_PURCHASE_STATUSES, type ClientPurchaseStatus } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import {
  ClientInput,
  fieldErrors,
  formatCents,
  formatDay,
  invoiceText,
  LIMITS,
  STATUS_LABEL,
  STATUS_OPTIONS,
} from "~/lib/ledger";
import {
  findClient,
  listClientPurchases,
  localToday,
  markInvoiced,
  setPurchaseStatus,
  unmarkInvoiced,
  utcToday,
} from "~/lib/ledger.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/client";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.client.label ?? "Client"} · ${site.name}` }];
}

export async function loader({ request, context, params }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const mine = ownedBy(getApp(context).db, user.id);
  const found = await findClient(mine, params.clientId);
  if (!found) throw data(null, { status: 404 });
  const purchases = await listClientPurchases(mine, found.id);
  return {
    client: {
      id: found.id,
      label: found.label,
      project: found.project,
      archived: found.archivedAt !== null,
      sample: found.sample,
    },
    purchases,
    today: utcToday(),
  };
}

const StatusInput = z.enum(CLIENT_PURCHASE_STATUSES);

type ActionResult = { intent: string; ok: boolean; message: string | null; errors: Record<string, string> };
const done = (intent: string, message: string | null = null): ActionResult => ({
  intent,
  ok: true,
  message,
  errors: {},
});
const refused = (intent: string, message: string, errors: Record<string, string> = {}) =>
  data<ActionResult>({ intent, ok: false, message, errors }, { status: 400 });

export async function action({ request, context, params }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  await requireLedgerWrites(getApp(context), user.id);
  const mine = ownedBy(getApp(context).db, user.id);
  const found = await findClient(mine, params.clientId);
  if (!found) throw data(null, { status: 404 });
  const form = await request.formData();
  const intent = formText(form, "intent");
  const today = localToday(formText(form, "today"));

  switch (intent) {
    case "status": {
      const status = StatusInput.safeParse(formText(form, "status"));
      if (!status.success) return refused(intent, "Choose a status.", { status: "Choose a status." });
      await setPurchaseStatus(mine, found.id, formText(form, "purchaseId"), status.data, today);
      return done(intent);
    }
    case "invoice": {
      const ids = form.getAll("purchaseId").filter((id): id is string => typeof id === "string");
      const marked = await markInvoiced(mine, found.id, ids, today);
      return done(
        intent,
        marked === 0 ? "Nothing left to mark." : `Marked ${marked} ${marked === 1 ? "item" : "items"} as invoiced.`,
      );
    }
    case "uninvoice": {
      await unmarkInvoiced(mine, found.id, formText(form, "purchaseId"));
      return done(intent, "Put back on what the client owes.");
    }
    case "edit-client": {
      const parsed = ClientInput.safeParse({ label: formText(form, "label"), project: formText(form, "project") });
      if (!parsed.success) {
        return refused(intent, "Check the client's details.", fieldErrors(parsed.error));
      }
      await mine.update(client, parsed.data, eq(client.id, found.id));
      return done(intent, "Saved.");
    }
    case "archive":
    case "unarchive": {
      await mine.update(client, { archivedAt: intent === "archive" ? new Date() : null }, eq(client.id, found.id));
      return done(
        intent,
        intent === "archive" ? "Archived. It's under “Archived clients” on the list." : "Back on the list.",
      );
    }
    case "delete-client": {
      if (formText(form, "confirm") !== "yes") {
        return refused(intent, "Tick the box to confirm.", { confirm: "Tick the box to confirm." });
      }
      // Its purchases go with it (on delete cascade).
      await mine.delete(client, eq(client.id, found.id));
      throw redirect("/dashboard", 303);
    }
    default:
      return refused(intent, "Unknown action.");
  }
}

type Purchase = Route.ComponentProps["loaderData"]["purchases"][number];

export default function ClientPage({ loaderData }: Route.ComponentProps) {
  const { client: current, purchases, today: serverToday } = loaderData;
  const today = useLocalToday(serverToday);
  const toReturn = purchases.filter((row) => row.status === "to_return");
  const owed = purchases.filter((row) => row.status === "kept" && row.invoicedOn === null);
  const invoiced = purchases.filter((row) => row.status === "kept" && row.invoicedOn !== null);
  const undecided = purchases.filter((row) => row.status === "undecided").length;
  const days = groupByDay(purchases);

  return (
    <div className="flex flex-col gap-8 py-8 sm:py-12">
      <p className="text-sm">
        <TextLink to="/dashboard">All clients</TextLink>
      </p>
      {current.sample ? <SampleNotice /> : null}
      <header className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-3xl font-semibold tracking-tight break-words">
            {current.label}
            {current.project ? <span className="text-muted-foreground"> · {current.project}</span> : null}
          </h1>
          <p className="text-muted-foreground">
            {purchases.length} {purchases.length === 1 ? "purchase" : "purchases"} · {toReturn.length} to return
            {undecided > 0 ? ` · ${undecided} undecided` : ""}
            {current.archived ? " · archived" : ""}
          </p>
        </div>
        <Button asChild size="lg" className="self-start">
          <Link to={`/clients/${current.id}/purchases/new`}>Log a purchase</Link>
        </Button>
      </header>

      <section aria-labelledby="purchases-heading" className="flex flex-col gap-4">
        <h2 id="purchases-heading" className="text-xl font-semibold">
          Purchases
        </h2>
        {purchases.length === 0 ? (
          <p className="text-muted-foreground">
            Nothing logged yet. Log each purchase as you buy it, then mark what the client kept after the session.
          </p>
        ) : (
          days.map(({ day, rows }) => (
            <div key={day} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-muted-foreground">
                Bought {formatDay(day, today)} · {formatCents(rows.reduce((sum, row) => sum + row.costCents, 0))}
              </h3>
              <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card">
                {rows.map((row) => (
                  <PurchaseRow key={row.id} row={row} today={today} serverToday={serverToday} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <StillToReturn rows={toReturn} today={today} />
        <ClientOwes
          clientName={current.project ? `${current.label} · ${current.project}` : current.label}
          owed={owed}
          invoiced={invoiced}
          today={today}
          serverToday={serverToday}
        />
      </div>

      <ClientSettings current={current} />
    </div>
  );
}

function groupByDay(rows: Purchase[]) {
  const days: { day: string; rows: Purchase[] }[] = [];
  for (const row of rows) {
    const last = days.at(-1);
    if (last?.day === row.boughtOn) last.rows.push(row);
    else days.push({ day: row.boughtOn, rows: [row] });
  }
  return days;
}

function PurchaseRow({ row, today, serverToday }: { row: Purchase; today: string; serverToday: string }) {
  const fetcher = useFetcher<typeof action>();
  const pending = fetcher.formData?.get("status");
  const status = (typeof pending === "string" ? pending : row.status) as ClientPurchaseStatus;
  const details = [
    row.store,
    row.card,
    (status === "to_return" || status === "undecided") && row.returnBy
      ? `return by ${formatDay(row.returnBy, today)}`
      : null,
    status === "returned" && row.returnedOn ? `returned ${formatDay(row.returnedOn, today)}` : null,
    row.invoicedOn ? `invoiced ${formatDay(row.invoicedOn, today)}` : null,
  ].filter(Boolean);
  const selectId = `status-${row.id}`;

  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex items-baseline justify-between gap-3">
          <Link
            to={`/purchases/${row.id}`}
            className="rounded-sm font-medium wrap-anywhere underline-offset-4 hover:underline"
            aria-label={`Edit ${row.item}`}
          >
            {row.item}
          </Link>
          <span className="shrink-0 tabular-nums">{formatCents(row.costCents)}</span>
        </div>
        {details.length > 0 ? (
          <p className="text-sm wrap-anywhere text-muted-foreground">{details.join(" · ")}</p>
        ) : null}
      </div>
      <fetcher.Form method="post" className="flex items-center gap-2">
        <input type="hidden" name="intent" value="status" />
        <input type="hidden" name="purchaseId" value={row.id} />
        <LocalTodayInput fallback={serverToday} />
        <label htmlFor={selectId} className="sr-only">
          Status of {row.item}
        </label>
        <select
          id={selectId}
          name="status"
          value={status}
          onChange={(event) => void fetcher.submit(event.currentTarget.form)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {STATUS_LABEL[option]}
            </option>
          ))}
        </select>
        <noscript>
          <Button type="submit" size="sm" variant="outline">
            Save
          </Button>
        </noscript>
        <span className="sr-only" role="status">
          {fetcher.state === "idle" && fetcher.data?.intent === "status" ? `${row.item}: ${STATUS_LABEL[status]}` : ""}
        </span>
      </fetcher.Form>
    </li>
  );
}

function StillToReturn({ rows, today }: { rows: Purchase[]; today: string }) {
  const total = rows.reduce((sum, row) => sum + row.costCents, 0);
  return (
    <section aria-labelledby="to-return-heading">
      <Card className="h-full">
        <CardHeader>
          <CardTitle>
            <h2 id="to-return-heading" className="text-xl font-semibold">
              Still to return
            </h2>
          </CardTitle>
          <CardDescription>
            {rows.length === 0
              ? "Nothing waiting to go back."
              : `${rows.length} ${rows.length === 1 ? "item" : "items"} · ${formatCents(total)}`}
          </CardDescription>
        </CardHeader>
        {rows.length > 0 ? (
          <CardContent>
            <ul className="flex flex-col divide-y divide-border">
              {rows.map((row) => (
                <li key={row.id} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0 wrap-anywhere">
                    {row.item}
                    <span className="block text-sm text-muted-foreground">
                      {[row.store, row.card, row.returnBy ? `by ${formatDay(row.returnBy, today)}` : "no return-by day"]
                        .filter(Boolean)
                        .join(" · ")}
                      {row.returnBy && row.returnBy < today ? (
                        <span className="text-destructive"> · past due</span>
                      ) : null}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">{formatCents(row.costCents)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        ) : null}
      </Card>
    </section>
  );
}

/** One fetcher for "Mark as invoiced" and every row's Undo, so the card shows the message of whichever ran last. */
const OWES_FETCHER = "client-owes";

function ClientOwes({
  clientName,
  owed,
  invoiced,
  today,
  serverToday,
}: {
  clientName: string;
  owed: Purchase[];
  invoiced: Purchase[];
  today: string;
  serverToday: string;
}) {
  const fetcher = useFetcher<typeof action>({ key: OWES_FETCHER });
  const [copy, setCopy] = useState<{ how: "copied" | "manual"; text: string } | null>(null);
  const total = owed.reduce((sum, row) => sum + row.costCents, 0);
  const text = invoiceText(clientName, owed, today);
  // Only while it matches: an item kept or changed since isn't in what was copied.
  const copied = copy?.how === "copied" && copy.text === text;
  const message = fetcher.data && ["invoice", "uninvoice"].includes(fetcher.data.intent) ? fetcher.data.message : null;

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text);
      setCopy({ how: "copied", text });
    } catch {
      setCopy({ how: "manual", text });
    }
  }

  return (
    <section aria-labelledby="owes-heading">
      <Card className="h-full">
        <CardHeader>
          <CardTitle>
            <h2 id="owes-heading" className="text-xl font-semibold">
              Client owes you for product
            </h2>
          </CardTitle>
          <CardDescription>Kept items not yet invoiced.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="flex items-baseline justify-between gap-3">
            <strong className="text-3xl font-semibold tabular-nums">{formatCents(total)}</strong>
            <span className="text-sm text-muted-foreground">
              {owed.length} {owed.length === 1 ? "item" : "items"} kept
            </span>
          </p>
          {message ? <FormAlert tone="success" title={message} /> : null}
          {owed.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => void copyText()}>
                Copy for invoice
              </Button>
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="invoice" />
                <LocalTodayInput fallback={serverToday} />
                {owed.map((row) => (
                  <input key={row.id} type="hidden" name="purchaseId" value={row.id} />
                ))}
                <Button type="submit" variant="secondary" disabled={fetcher.state !== "idle"}>
                  Mark as invoiced
                </Button>
              </fetcher.Form>
            </div>
          ) : null}
          <p role="status" className="text-sm text-muted-foreground">
            {copied ? "Copied. Paste it into your invoice." : ""}
          </p>
          {copy?.how === "manual" ? (
            <div className="flex flex-col gap-2">
              <label htmlFor="invoice-text" className="text-sm font-medium">
                Copy this text into your invoice
              </label>
              <Textarea
                id="invoice-text"
                readOnly
                rows={Math.min(10, owed.length + 2)}
                value={text}
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
          ) : null}
          {invoiced.length > 0 ? (
            <details>
              <summary className="cursor-pointer rounded-sm text-sm font-medium">
                Already invoiced ({invoiced.length})
              </summary>
              <ul className="mt-2 flex flex-col divide-y divide-border">
                {invoiced.map((row) => (
                  <InvoicedRow key={row.id} row={row} today={today} />
                ))}
              </ul>
            </details>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}

function InvoicedRow({ row, today }: { row: Purchase; today: string }) {
  // The card's fetcher, not the row's own: Undo removes this row, and the card shows the result's message.
  const fetcher = useFetcher<typeof action>({ key: OWES_FETCHER });
  return (
    <li className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="min-w-0 wrap-anywhere">
        {row.item} · {formatCents(row.costCents)}
        <span className="block text-muted-foreground">invoiced {formatDay(row.invoicedOn ?? "", today)}</span>
      </span>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="uninvoice" />
        <input type="hidden" name="purchaseId" value={row.id} />
        <Button type="submit" size="sm" variant="ghost" aria-label={`Put ${row.item} back on what the client owes`}>
          Undo
        </Button>
      </fetcher.Form>
    </li>
  );
}

function ClientSettings({
  current,
}: {
  current: { id: string; label: string; project: string; archived: boolean; sample: boolean };
}) {
  const edit = useFetcher<typeof action>();
  const archive = useFetcher<typeof action>();
  const remove = useFetcher<typeof action>();
  const editErrors = edit.data?.errors ?? {};

  return (
    <section aria-labelledby="settings-heading" className="flex flex-col gap-4">
      <h2 id="settings-heading" className="text-xl font-semibold">
        Client details
      </h2>
      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer rounded-sm font-medium">Edit name and project</summary>
        <edit.Form method="post" className="mt-4 flex flex-col gap-4">
          <input type="hidden" name="intent" value="edit-client" />
          {edit.data?.message && edit.state === "idle" ? (
            <FormAlert tone={edit.data.ok ? "success" : "error"} title={edit.data.message} />
          ) : null}
          <TextField
            id="edit-label"
            name="label"
            label="Client"
            defaultValue={current.label}
            required
            maxLength={LIMITS.clientLabel}
            autoComplete="off"
            error={editErrors.label}
          />
          <TextField
            id="edit-project"
            name="project"
            label="Project (optional)"
            defaultValue={current.project}
            maxLength={LIMITS.project}
            autoComplete="off"
            error={editErrors.project}
          />
          <Button type="submit" className="self-start" disabled={edit.state !== "idle"}>
            Save
          </Button>
        </edit.Form>
      </details>

      <archive.Form method="post" className="flex flex-col gap-2">
        <input type="hidden" name="intent" value={current.archived ? "unarchive" : "archive"} />
        {archive.data?.message && archive.state === "idle" ? (
          <FormAlert tone="success" title={archive.data.message} />
        ) : null}
        <Button type="submit" variant="outline" className="self-start" disabled={archive.state !== "idle"}>
          {current.archived ? "Move back to the client list" : "Archive this client"}
        </Button>
        <p className="text-sm text-muted-foreground">
          {current.archived
            ? "Archived clients keep their purchases."
            : "Archiving takes the client off your list and keeps everything. Its returns stay on the return list."}
        </p>
      </archive.Form>

      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer rounded-sm font-medium text-destructive">Delete this client</summary>
        <remove.Form method="post" className="mt-4 flex flex-col gap-3">
          <input type="hidden" name="intent" value="delete-client" />
          {remove.data?.message && remove.state === "idle" ? (
            <FormAlert tone="error" title={remove.data.message} />
          ) : null}
          <p className="text-sm">
            Deleting removes the client and every purchase logged for them. This can't be undone.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="confirm" value="yes" required className="size-4" />
            Delete {current.label} and all their purchases
          </label>
          <Button type="submit" variant="destructive" className="self-start" disabled={remove.state !== "idle"}>
            Delete client
          </Button>
        </remove.Form>
      </details>
    </section>
  );
}
