import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { Button } from "~/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "~/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { authErrorMessage, getAuthClient } from "~/lib/auth-client";
import { easternWords } from "~/lib/eastern-time";
import { formText } from "~/lib/forms";
import { paidStatus } from "~/lib/paid-year.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/account";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Account · ${site.name}` }];
}

/**
 * Export my data and delete my account. The page has no action: the export is a GET (account/export.csv) and the
 * deletion goes from the browser to Better Auth's /delete-user, which checks the password, its origin and its rate
 * limit (auth-config.server.ts).
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const { user } = await requireUser(request, context);
  const app = getApp(context);
  const { years, limited } = await paidStatus(app, user.id);
  return {
    user: { name: user.name, email: user.email, createdAt: user.createdAt },
    // In words here, so the page shows the same text before and after it loads. Empty while no day is set.
    years: years.map(({ start, end }) => ({ start: easternWords(start), end: easternWords(end) })),
    limited:
      limited && app.config.paidFrom
        ? { paidFrom: easternWords(app.config.paidFrom), supportEmail: app.config.supportEmail }
        : null,
  };
}

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

export default function Account({ loaderData }: Route.ComponentProps) {
  const { user, years, limited } = loaderData;
  const lastYear = years.at(-1);
  return (
    <div className="flex max-w-2xl flex-col gap-8 py-8 sm:py-12">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-semibold tracking-tight">Your account</h1>
        <p className="wrap-anywhere text-muted-foreground">
          {user.name} · {user.email} · since {dateFormat.format(new Date(user.createdAt))}
        </p>
      </header>

      {limited ? (
        <FormAlert tone="error" title="You can’t add or change anything right now">
          <p>
            {site.name} became a paid app on {limited.paidFrom}, and{" "}
            {lastYear ? `your year ended on ${lastYear.end}` : "your account has no paid year"}. You can still see
            everything you’ve added, download it and delete your account.
            {limited.supportEmail ? ` To go on, write to ${limited.supportEmail}.` : null}
          </p>
        </FormAlert>
      ) : null}

      {lastYear ? (
        <section aria-labelledby="year-heading">
          <Card>
            <CardHeader>
              <CardTitle>
                <h2 id="year-heading" className="text-xl font-semibold">
                  Your founding year
                </h2>
              </CardTitle>
              <CardDescription>
                It doesn’t renew by itself. We email you a month before it ends, with the price to renew.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {years.map(({ start, end }) => (
                <p key={start}>
                  {start} to {end}
                </p>
              ))}
            </CardContent>
          </Card>
        </section>
      ) : null}

      <section aria-labelledby="export-heading">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="export-heading" className="text-xl font-semibold">
                Export your data
              </h2>
            </CardTitle>
            <CardDescription>
              One spreadsheet file (CSV) with everything {site.name} stores about you: your account, your sign-ins,
              every row you&apos;ve added, and how many days you&apos;ve used it and the last one (not what you did).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" className="w-fit">
              {/* A plain link: the browser downloads the file. */}
              <a href="/account/export.csv" download>
                <Download aria-hidden="true" />
                Download my data
              </a>
            </Button>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="delete-heading">
        <Card>
          <CardHeader>
            <CardTitle>
              <h2 id="delete-heading" className="text-xl font-semibold">
                Delete your account
              </h2>
            </CardTitle>
            <CardDescription>
              This deletes your account and everything you&apos;ve added, straight away. It can&apos;t be undone, so
              download your data first if you want a copy. If you paid, this doesn&apos;t refund you or remove the
              payment records: Stripe keeps its own, and we keep the short one described on the{" "}
              <TextLink to="/privacy">privacy page</TextLink>, which includes your email address.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DeleteAccountForm />
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function DeleteAccountForm() {
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    const { error } = await getAuthClient().deleteUser({ password: formText(form, "password") });
    if (error) {
      setError(authErrorMessage(error, "Couldn't delete your account. Try again."));
      setPending(false);
      return;
    }
    void navigate("/sign-in?notice=account-deleted", { replace: true });
  }

  return (
    <form method="post" onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-4">
      {error ? <FormAlert tone="error" title={error} /> : null}
      <Field>
        <FieldLabel htmlFor="delete-password">Your password</FieldLabel>
        <Input
          id="delete-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-describedby="delete-password-hint"
        />
        <FieldDescription id="delete-password-hint">
          We ask for it so nobody else can delete your account.
        </FieldDescription>
      </Field>
      <Button type="submit" variant="destructive" className="self-start" disabled={pending}>
        <Trash2 aria-hidden="true" />
        {pending ? "Deleting…" : "Delete my account"}
      </Button>
    </form>
  );
}
