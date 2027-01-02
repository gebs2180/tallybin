/** The landing page that tests demand: what the ledger will do, what it will cost, and an early-access list. */
import { data, Form, Link, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { Turnstile } from "~/components/turnstile";
import { WhoRunsThis } from "~/components/who-runs-this";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Textarea } from "~/components/ui/textarea";
import { getApp } from "~/lib/app-context.server";
import { site } from "~/lib/site";
import { trafficSource } from "~/lib/traffic";
import { HONEYPOT_FIELD, PRIVACY_EMAIL, TRACKING_QUESTION, WAITLIST_LIMITS } from "~/lib/waitlist";
import { joinWaitlist } from "~/lib/waitlist.server";

import type { Route } from "./+types/home";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: `A product ledger for professional organizers · ${site.name}` },
    { name: "description", content: site.description },
    // Only the launched site belongs in search results.
    ...(loaderData?.indexable ? [] : [{ name: "robots", content: "noindex" }]),
  ];
}

export function loader({ request, context }: Route.LoaderArgs) {
  const { config } = getApp(context);
  return {
    source: trafficSource(new URL(request.url).searchParams.get("utm_source")),
    turnstileSiteKey: config.turnstile?.siteKey ?? null,
    indexable: config.appEnv === "production",
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const app = getApp(context);
  // Turnstile isn't read while WAITLIST_ENABLED is "false", so the list takes no sign-ups without it.
  if (!app.config.features.waitlist) throw data(null, { status: 404 });
  const result = await joinWaitlist(app, request, await request.formData());
  return result.joined ? result : data(result, { status: result.status });
}

const STEPS = [
  {
    title: "Log it at the store",
    body: "Add each purchase to a client: what you bought, where, what it cost and which card paid. Receipt photos are next.",
  },
  {
    title: "Mark what stays and what goes back",
    body: "After the session, tick what the client kept. The rest lands on one returns list with its store, card and return-by day.",
  },
  {
    title: "Bill the client",
    body: "See what each client owes you for product, item by item, ready to copy into your invoice.",
  },
];

export default function Home({ loaderData, actionData }: Route.ComponentProps) {
  return (
    <div className="flex flex-col gap-12 py-10 sm:py-16">
      <section className="flex flex-col items-start gap-5" aria-labelledby="home-heading">
        <Badge variant="secondary">For professional organizers</Badge>
        <h1 id="home-heading" className="max-w-2xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          Every bin you buy for a client, tracked: what, where, which card, and what goes back.
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          A ledger for the product you buy on your clients&apos; behalf, so receipts and returns stop living in your
          notes app.
        </p>
        <p className="max-w-xl rounded-lg border border-border bg-card p-4">
          <strong className="font-semibold">{site.name} is in early access.</strong> A first version works: clients,
          purchases, the returns list and what each client owes. It&apos;s free while we find out whether organizers
          want it, and accounts are by invitation. Join the list to get one.
        </p>
        <Button asChild size="lg" variant="outline">
          <a href="#waitlist">Go to the early-access list</a>
        </Button>
        {/* In invite mode the header has no "Sign in" link, and people with an account do come back by this page. */}
        <p>
          Already have an account?{" "}
          <Link to="/sign-in" className="font-medium text-primary underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </section>

      <section className="flex flex-col gap-4" aria-labelledby="steps-heading">
        <h2 id="steps-heading" className="text-xl font-semibold">
          How it works
        </h2>
        <ol className="grid gap-4 md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title}>
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>
                    <h3 className="text-base font-semibold">
                      {index + 1}. {step.title}
                    </h3>
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-muted-foreground">{step.body}</CardContent>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="price-heading">
        <h2 id="price-heading" className="text-xl font-semibold">
          Planned price
        </h2>
        <p className="text-2xl font-semibold">$12 a month for your business</p>
        <p className="max-w-xl text-muted-foreground">
          There is nothing to pay today: early access is free, and joining the list is free.
        </p>
      </section>

      <section id="waitlist" className="flex max-w-xl scroll-mt-4 flex-col gap-5" aria-labelledby="waitlist-heading">
        <h2 id="waitlist-heading" className="text-xl font-semibold">
          Join the early-access list
        </h2>
        {actionData?.joined ? (
          <FormAlert tone="success" title="You're on the list">
            Thank you. We&apos;ll email you about early access.
          </FormAlert>
        ) : (
          <WaitlistForm loaderData={loaderData} actionData={actionData} />
        )}
        <WhoRunsThis />
      </section>

      <section id="privacy" className="flex max-w-xl scroll-mt-4 flex-col gap-3" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading" className="text-xl font-semibold">
          Privacy
        </h2>
        <div className="flex flex-col gap-3 text-sm text-muted-foreground">
          <p>
            <strong className="font-semibold text-foreground">What we store:</strong> your business email, your business
            name, city and answer if you add them, the date, and whether you came from a note from us or somewhere else.
            Please leave clients&apos; names and card numbers out of your answer.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Why:</strong> to decide whether to keep building{" "}
            {site.name}, and to email you about it. We may quote answers without your name or business. We don&apos;t
            sell or share your details. If we stop, we delete the list.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Also:</strong> we count page views by day and source,
            without cookies. To stop spam, we keep a scrambled form of your network address when you use the form, and
            delete it at the next visit to this site after a day. Cloudflare hosts this site and runs the spam check,
            and Resend sends our email. If you have an account, we count how many days you use it and note the last one,
            not what you do. Your account also holds what you enter in the ledger: clients&apos; nicknames and project
            lines, card names (never card numbers), the purchases you log and what you send through the feedback box.
            Only your account can see them, and they go when the account goes.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Deletion:</strong> email{" "}
            <a className="font-medium text-primary underline underline-offset-4" href={`mailto:${PRIVACY_EMAIL}`}>
              {PRIVACY_EMAIL}
            </a>{" "}
            from the address you signed up with to see or delete what we hold. If you have an account, you can download
            your account&apos;s data or delete the account from your account page; deleting it removes the waitlist
            entry with the same address too. The{" "}
            <Link to="/privacy" className="font-medium text-primary underline underline-offset-4">
              privacy page
            </Link>{" "}
            lists everything an account stores.
          </p>
        </div>
      </section>
    </div>
  );
}

function WaitlistForm({ loaderData, actionData }: Pick<Route.ComponentProps, "loaderData" | "actionData">) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  const failed = actionData && !actionData.joined ? actionData : null;
  return (
    <Form method="post" preventScrollReset className="flex flex-col gap-6">
      {failed ? (
        <FormAlert tone="error" title="Couldn't add you yet">
          {failed.error}
        </FormAlert>
      ) : null}
      <input type="hidden" name="utmSource" value={loaderData.source} />
      {/* Honeypot: off screen, out of the tab order and hidden from screen readers. */}
      <div className="absolute -left-[10000px]" aria-hidden="true">
        <label htmlFor={HONEYPOT_FIELD}>Leave this empty</label>
        <input id={HONEYPOT_FIELD} name={HONEYPOT_FIELD} type="text" tabIndex={-1} autoComplete="off" />
      </div>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="email">Business email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            spellCheck={false}
            maxLength={WAITLIST_LIMITS.email}
            defaultValue={failed?.values.email}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="businessName">Business name (optional)</FieldLabel>
          <Input
            id="businessName"
            name="businessName"
            autoComplete="organization"
            maxLength={WAITLIST_LIMITS.businessName}
            defaultValue={failed?.values.businessName}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="city">City (optional)</FieldLabel>
          <Input
            id="city"
            name="city"
            autoComplete="address-level2"
            maxLength={WAITLIST_LIMITS.city}
            defaultValue={failed?.values.city}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="trackingAnswer">{TRACKING_QUESTION} (optional)</FieldLabel>
          <Textarea
            id="trackingAnswer"
            name="trackingAnswer"
            aria-describedby="trackingAnswer-hint"
            maxLength={WAITLIST_LIMITS.trackingAnswer}
            defaultValue={failed?.values.trackingAnswer}
          />
          <FieldDescription id="trackingAnswer-hint">
            A sentence or two is plenty. Leave out clients&apos; names and card numbers.
          </FieldDescription>
        </Field>
      </FieldGroup>
      {loaderData.turnstileSiteKey ? <Turnstile siteKey={loaderData.turnstileSiteKey} attempt={actionData} /> : null}
      <Button type="submit" size="lg" className="self-start" disabled={submitting}>
        {submitting ? "Joining…" : "Join the list"}
      </Button>
      <p className="text-sm text-muted-foreground">
        See{" "}
        <a className="font-medium text-primary underline underline-offset-4" href="#privacy">
          what we store and why
        </a>
        .
      </p>
    </Form>
  );
}
