import { useEffect, useRef } from "react";
import { data, Link, redirect, useFetcher, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { FoundingOffer } from "~/components/founding-offer";
import { TextField, useLocalToday } from "~/components/ledger";
import { SampleNotice } from "~/components/sample-notice";
import { TextLink } from "~/components/text-link";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "~/components/ui/card";
import { ownedBy } from "~/db/owned.server";
import { client, type PurchaseStatus } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { formText } from "~/lib/forms";
import { foundingOfferFor } from "~/lib/founding-offer.server";
import { ClientInput, fieldErrors, formatCents, LIMITS } from "~/lib/ledger";
import { listClients, listToReturn, utcToday } from "~/lib/ledger.server";
import { loadedAhead } from "~/lib/page-views.server";
import { clearSampleData, hasSampleData } from "~/lib/sample-data.server";
import { log, serializeError } from "~/lib/log.server";
import { createCheckoutSession, hasPaidPurchase, listPurchases } from "~/lib/payments.server";
import { requireLedgerWrites } from "~/lib/paid-year.server";
import { EXAMPLE_PRODUCT, findProduct, formatPrice, FOUNDING_YEAR, productName } from "~/lib/products";
import { site } from "~/lib/site";
import { createStripe } from "~/lib/stripe.server";

import type { Route } from "./+types/dashboard";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Clients · ${site.name}` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const { db, config } = getApp(context);
  const mine = ownedBy(db, user.id);
  const today = utcToday();
  const [clients, toReturn, sample, purchases, foundingOffer] = await Promise.all([
    listClients(mine),
    listToReturn(mine),
    hasSampleData(mine),
    config.features.checkout ? listPurchases(db, user.id) : Promise.resolve([]),
    foundingOfferFor(
      config.foundingOfferUrl,
      mine,
      user.createdAt,
      !config.foundingOfferClosing && !loadedAhead(request),
    ),
  ]);
  return {
    user: { name: user.name, email: user.email },
    // "Your 12 months start the day it becomes a paid app" is for while no day is set. Then the account page has the dates.
    foundingMember: !config.paidFrom && (await hasPaidPurchase(db, user.id, FOUNDING_YEAR.id)),
    clients,
    sample,
    toReturn: {
      count: toReturn.length,
      // The days, not a count of the late ones: "late" is by the organizer's own day, which only the page knows.
      returnByDays: toReturn.flatMap((row) => row.returnBy ?? []),
    },
    foundingOffer,
    today,
    purchases,
    product: EXAMPLE_PRODUCT,
    showCheckout: config.features.checkout,
    checkoutEnabled: config.stripe !== undefined,
    checkoutCancelled: new URL(request.url).searchParams.get("checkout") === "cancelled",
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  const { db, config } = getApp(context);
  const mine = ownedBy(db, user.id);
  const form = await request.formData();

  switch (form.get("intent")) {
    case "add-client": {
      await requireLedgerWrites(getApp(context), user.id);
      const parsed = ClientInput.safeParse({ label: formText(form, "label"), project: formText(form, "project") });
      if (!parsed.success) {
        return data({ intent: "add-client", errors: fieldErrors(parsed.error), error: null }, { status: 400 });
      }
      const id = crypto.randomUUID();
      await mine.insert(client, { id, ...parsed.data });
      throw redirect(`/clients/${id}`, 303);
    }
    case "clear-sample": {
      await requireLedgerWrites(getApp(context), user.id);
      await clearSampleData(db, user.id);
      return { intent: "clear-sample", errors: {}, error: null };
    }
    case "checkout": {
      if (!config.features.checkout) {
        return data({ intent: "checkout", errors: {}, error: "Checkout is switched off." }, { status: 404 });
      }
      const product = findProduct(formText(form, "productId"));
      if (!product) return data({ intent: "checkout", errors: {}, error: "Unknown product." }, { status: 400 });
      if (!config.stripe) {
        return data({ intent: "checkout", errors: {}, error: "Checkout isn't configured yet." }, { status: 503 });
      }
      let checkoutUrl: string;
      try {
        checkoutUrl = await createCheckoutSession({
          stripe: createStripe(config.stripe),
          db,
          appUrl: config.appUrl,
          product,
          customer: { id: user.id, email: user.email },
        });
      } catch (error) {
        log.error("stripe.checkout.failed", { error: serializeError(error) });
        return data({ intent: "checkout", errors: {}, error: "Couldn't start checkout. Try again." }, { status: 502 });
      }
      throw redirect(checkoutUrl, 303);
    }
    default:
      return data({ intent: null, errors: {}, error: "Unknown action." }, { status: 400 });
  }
}

const STATUS_LABEL: Record<PurchaseStatus, string> = {
  pending: "Processing",
  paid: "Paid",
  failed: "Failed",
  expired: "Expired",
  refunded: "Refunded",
  charged_back: "Charged back",
};

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

type ClientSummary = Route.ComponentProps["loaderData"]["clients"][number];

export default function Dashboard({ loaderData, actionData }: Route.ComponentProps) {
  const {
    foundingMember,
    clients,
    sample,
    toReturn,
    foundingOffer,
    today,
    purchases,
    product,
    showCheckout,
    checkoutEnabled,
    checkoutCancelled,
  } = loaderData;
  const navigation = useNavigation();
  const checkoutPending = navigation.state !== "idle" && navigation.formData?.get("intent") === "checkout";
  const checkoutError = actionData?.intent === "checkout" ? actionData.error : null;
  const active = clients.filter((row) => !row.archived);
  const archived = clients.filter((row) => row.archived);

  return (
    <div className="flex flex-col gap-8 py-8 sm:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">Clients</h1>
        <p className="text-muted-foreground">What you bought for each client, what they kept and what goes back.</p>
        {foundingMember ? (
          <p className="max-w-prose text-sm text-muted-foreground">
            <strong className="font-semibold text-foreground">You’re a founding member, thank you.</strong> Your 12
            months start the day {site.name} becomes a paid app; it’s free until then.
          </p>
        ) : null}
      </header>

      {sample ? <SampleNotice /> : null}
      {actionData?.intent === "clear-sample" ? (
        <FormAlert tone="success" title="Sample data cleared.">
          {clients.some((row) => row.purchases > 0)
            ? "The purchases you added or moved to your own clients are still here."
            : null}
        </FormAlert>
      ) : null}

      <ToReturnSummary {...toReturn} serverToday={today} />

      {foundingOffer ? <FoundingOffer {...foundingOffer} /> : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section aria-labelledby="clients-heading" className="flex flex-col gap-3">
          <h2 id="clients-heading" className="sr-only">
            Your clients
          </h2>
          {active.length === 0 ? (
            <p className="text-muted-foreground">
              {archived.length === 0
                ? "No clients yet. Add your first one to start logging purchases."
                : "No active clients."}
            </p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Active clients">
              {active.map((row) => (
                <ClientRow key={row.id} row={row} />
              ))}
            </ul>
          )}
          {archived.length > 0 ? (
            <details className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer rounded-sm font-medium">Archived clients ({archived.length})</summary>
              <ul className="mt-3 flex flex-col gap-3" aria-label="Archived clients">
                {archived.map((row) => (
                  <ClientRow key={row.id} row={row} />
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <NewClientForm actionData={actionData} />
      </div>

      <p className="text-sm text-muted-foreground">
        <TextLink to="/cards">Your cards</TextLink>: rename or remove the card names you pay with. Something wrong or
        missing? <TextLink to="/feedback">Send feedback</TextLink>.
      </p>

      <section aria-labelledby="checkout-heading" hidden={!showCheckout}>
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="checkout-heading" className="text-xl font-semibold">
                {product.name}
              </h2>
            </CardTitle>
            <CardDescription>{product.description}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="text-2xl font-semibold">{formatPrice(product.unitAmount, product.currency)}</p>
            {checkoutCancelled ? <FormAlert tone="success" title="Checkout cancelled. You weren't charged." /> : null}
            {checkoutError ? <FormAlert tone="error" title={checkoutError} /> : null}
            {checkoutEnabled ? (
              <form method="post">
                <input type="hidden" name="intent" value="checkout" />
                <input type="hidden" name="productId" value={product.id} />
                <Button type="submit" size="lg" disabled={checkoutPending}>
                  {checkoutPending ? "Opening checkout…" : "Buy with Stripe (test mode)"}
                </Button>
              </form>
            ) : (
              <p className="text-muted-foreground">
                Checkout is off: add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET to .dev.vars to try it.
              </p>
            )}
          </CardContent>
          <CardFooter className="flex-col items-stretch gap-3">
            <h3 className="text-sm font-semibold">Your purchases</h3>
            {purchases.length === 0 ? (
              <p className="text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm" aria-label="Your purchases">
                {purchases.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {productName(item.productId)}
                      {item.amountTotal !== null && item.currency
                        ? ` · ${formatPrice(item.amountTotal, item.currency)}`
                        : null}
                      <span className="text-muted-foreground"> · {dateFormat.format(item.createdAt)} UTC</span>
                    </span>
                    <Badge variant="outline">{STATUS_LABEL[item.status]}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardFooter>
        </Card>
      </section>
    </div>
  );
}

function ToReturnSummary({
  count,
  returnByDays,
  serverToday,
}: {
  count: number;
  returnByDays: string[];
  serverToday: string;
}) {
  const today = useLocalToday(serverToday);
  const overdue = returnByDays.filter((day) => day < today).length;
  if (count === 0) {
    return <p className="text-sm text-muted-foreground">Nothing to return right now.</p>;
  }
  return (
    <Link
      to="/to-return"
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4 hover:bg-muted"
    >
      <span className="font-medium">
        {count} {count === 1 ? "item" : "items"} to return
        {overdue > 0 ? <span className="text-destructive"> · {overdue} past the return-by day</span> : null}
      </span>
      <span className="text-sm font-medium text-primary underline underline-offset-4">See the return list</span>
    </Link>
  );
}

function ClientRow({ row }: { row: ClientSummary }) {
  return (
    <li>
      <Link
        to={`/clients/${row.id}`}
        className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 hover:bg-muted"
      >
        <span className="flex flex-wrap items-center gap-2 font-semibold wrap-anywhere">
          {row.label}
          {row.sample ? <Badge variant="outline">Sample</Badge> : null}
        </span>
        {row.project ? <span className="text-sm wrap-anywhere text-muted-foreground">{row.project}</span> : null}
        <span className="text-sm text-muted-foreground">
          {row.purchases} {row.purchases === 1 ? "purchase" : "purchases"}
          {row.toReturn > 0 ? ` · ${row.toReturn} to return` : ""}
          {row.owesCents > 0 ? ` · owes ${formatCents(row.owesCents)}` : ""}
        </span>
      </Link>
    </li>
  );
}

function NewClientForm({ actionData }: { actionData: Route.ComponentProps["actionData"] }) {
  const fetcher = useFetcher<typeof action>();
  const result = fetcher.data ?? (actionData?.intent === "add-client" ? actionData : undefined);
  const errors: Record<string, string> = result?.intent === "add-client" ? result.errors : {};
  const labelRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (errors.label) labelRef.current?.focus();
  }, [errors.label]);

  return (
    <section aria-labelledby="new-client-heading">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id="new-client-heading" className="text-xl font-semibold">
              New client
            </h2>
          </CardTitle>
          <CardDescription>A nickname is fine. No addresses needed.</CardDescription>
        </CardHeader>
        <CardContent>
          <fetcher.Form method="post" className="flex flex-col gap-4">
            <input type="hidden" name="intent" value="add-client" />
            <TextField
              ref={labelRef}
              id="client-label"
              name="label"
              label="Client"
              placeholder="e.g. The Parkers"
              required
              maxLength={LIMITS.clientLabel}
              autoComplete="off"
              error={errors.label}
            />
            <TextField
              id="client-project"
              name="project"
              label="Project (optional)"
              placeholder="e.g. Pantry + mudroom"
              maxLength={LIMITS.project}
              autoComplete="off"
              error={errors.project}
            />
            <Button type="submit" className="self-start" disabled={fetcher.state !== "idle"}>
              {fetcher.state !== "idle" ? "Adding…" : "Add client"}
            </Button>
          </fetcher.Form>
        </CardContent>
      </Card>
    </section>
  );
}
