import { useState } from "react";
import { data, redirect } from "react-router";

import { AuthLayout } from "~/components/auth-layout";
import { FormAlert } from "~/components/form-alert";
import { TextLink } from "~/components/text-link";
import { WhoRunsThis } from "~/components/who-runs-this";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "~/lib/auth-config.server";
import { getApp } from "~/lib/app-context.server";
import { authErrorMessage, getAuthClient } from "~/lib/auth-client";
import { getOptionalUser } from "~/lib/auth.server";
import { INVITE_FIELD, INVITE_PARAM, InviteCode } from "~/lib/invites";
import { formText } from "~/lib/forms";
import { safeRedirectPath, verifyEmailCallbackURL, withRedirectTo } from "~/lib/redirects";
import { site } from "~/lib/site";

import type { Route } from "./+types/sign-up";

export function meta(_: Route.MetaArgs) {
  return [
    { title: `Create an account · ${site.name}` },
    // An invite link carries its code in the URL (?invite=): send no Referer from this page at all, so the code can't
    // reach another site, or a log, through a link, a script or an image (the site-wide policy still sends the full
    // URL to this origin).
    { name: "referrer", content: "no-referrer" },
  ];
}

/**
 * ACCESS_MODE "open": anyone signs up. "invite": the form asks for an invite code, filled in from the invite link
 * (?invite=); Better Auth checks and uses it (auth-config.server.ts), so this page's check is only a convenience.
 * "closed": the page and the API answer as if sign-up didn't exist.
 */
export async function loader({ request, context }: Route.LoaderArgs) {
  const { access } = getApp(context).config.features;
  if (access === "closed") {
    throw data(null, { status: 404 });
  }
  const url = new URL(request.url);
  const redirectTo = safeRedirectPath(url.searchParams.get("redirectTo"));
  if (await getOptionalUser(request, context)) throw redirect(redirectTo);
  const invite = access === "invite" ? InviteCode.catch("").parse(url.searchParams.get(INVITE_PARAM) ?? "") : null;
  return { redirectTo, invite, minPasswordLength: MIN_PASSWORD_LENGTH, maxPasswordLength: MAX_PASSWORD_LENGTH };
}

type State =
  { status: "idle" | "submitting" } | { status: "error"; message: string } | { status: "sent"; email: string };

export default function SignUp({ loaderData }: Route.ComponentProps) {
  const { redirectTo, invite, minPasswordLength, maxPasswordLength } = loaderData;
  const [state, setState] = useState<State>({ status: "idle" });
  const [passwordShown, setPasswordShown] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = formText(form, "email").trim();
    setState({ status: "submitting" });
    setPasswordShown(false);
    const { error } = await getAuthClient().signUp.email({
      name: formText(form, "name").trim(),
      email,
      password: formText(form, "password"),
      callbackURL: verifyEmailCallbackURL(redirectTo),
      // Read by Better Auth's hooks in invite mode (auth-config.server.ts); ignored otherwise.
      ...(invite !== null ? { [INVITE_FIELD]: formText(form, INVITE_FIELD).trim() } : {}),
    });
    if (error) {
      setState({ status: "error", message: authErrorMessage(error) });
      return;
    }
    setState({ status: "sent", email });
  }

  if (state.status === "sent") {
    return <CheckYourEmail email={state.email} redirectTo={redirectTo} byInvite={invite !== null} />;
  }

  const submitting = state.status === "submitting";
  return (
    <AuthLayout
      title="Create an account"
      description={
        invite !== null
          ? `${site.name} is open by invite. It tracks what you buy for each client and what still has to go back. Your account starts with sample data, so you can look around before adding your own.`
          : `Sign up for ${site.name} with your email address.`
      }
      footer={
        <>
          <p>
            Already have an account? <TextLink to={withRedirectTo("/sign-in", redirectTo)}>Sign in</TextLink>
          </p>
          {/* An invited person was written to by a stranger: say who that is. */}
          {invite !== null ? <WhoRunsThis /> : null}
        </>
      }
    >
      {/* method="post" so that, if scripts fail to load, a submit never puts the password in the URL. */}
      <form method="post" onSubmit={(event) => void onSubmit(event)} className="flex flex-col gap-6">
        {state.status === "error" ? (
          <FormAlert tone="error" title="Couldn't create your account">
            {state.message}
          </FormAlert>
        ) : null}
        <FieldGroup>
          {invite !== null ? (
            <Field>
              <FieldLabel htmlFor="invite-code">Invite code</FieldLabel>
              <Input
                id="invite-code"
                name={INVITE_FIELD}
                defaultValue={invite}
                required
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby="invite-hint"
              />
              <FieldDescription id="invite-hint">
                {invite ? "Filled in from your link. Leave it as it is." : <>It&apos;s in the link you were sent.</>}
              </FieldDescription>
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="name">Name</FieldLabel>
            <Input id="name" name="name" autoComplete="name" required maxLength={100} />
          </Field>
          <Field>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input id="email" name="email" type="email" autoComplete="email" required spellCheck={false} />
          </Field>
          <Field className="relative">
            <FieldLabel htmlFor="password">Password</FieldLabel>
            <Input
              id="password"
              name="password"
              type={passwordShown ? "text" : "password"}
              autoComplete="new-password"
              // While shown it is a text field: keep a phone from capitalizing or correcting what is typed.
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              minLength={minPasswordLength}
              maxLength={maxPasswordLength}
              aria-describedby="password-hint"
            />
            {/* After the input, so Tab from Email still reaches the password first; drawn level with the label. */}
            <Button
              type="button"
              variant="link"
              className="absolute -top-2 right-0 w-auto! px-0"
              onClick={() => setPasswordShown(!passwordShown)}
            >
              {passwordShown ? "Hide password" : "Show password"}
            </Button>
            <FieldDescription id="password-hint">
              At least {minPasswordLength} characters. A short sentence is easy to remember.
            </FieldDescription>
          </Field>
        </FieldGroup>
        <Button type="submit" size="lg" disabled={submitting}>
          {submitting ? "Creating account…" : "Create account"}
        </Button>
        <p className="text-sm text-muted-foreground">
          Creating an account means you accept the{" "}
          <TextLink to="/terms" target="_blank" rel="noreferrer">
            terms
          </TextLink>
          . The{" "}
          <TextLink to="/privacy" target="_blank" rel="noreferrer">
            privacy page
          </TextLink>{" "}
          says what we store.
        </p>
      </form>
    </AuthLayout>
  );
}

type ResendState = { status: "idle" | "sending" | "sent" } | { status: "error"; message: string };

function CheckYourEmail({ email, redirectTo, byInvite }: { email: string; redirectTo: string; byInvite: boolean }) {
  const [resend, setResend] = useState<ResendState>({ status: "idle" });

  async function onResend() {
    setResend({ status: "sending" });
    const { error } = await getAuthClient().sendVerificationEmail({
      email,
      callbackURL: verifyEmailCallbackURL(redirectTo),
    });
    setResend(error ? { status: "error", message: authErrorMessage(error) } : { status: "sent" });
  }

  return (
    <AuthLayout title="Check your email" description="One more step to finish creating your account.">
      <div className="flex flex-col gap-4">
        <p>
          We sent a confirmation link to <strong className="font-semibold">{email}</strong>. Open it on this phone, in
          this same browser, to confirm your address and sign in. The link expires in 1 hour.
        </p>
        {resend.status === "sent" ? (
          <FormAlert tone="success" title="Look in your inbox again">
            If you still don&apos;t see it, check your spam folder. We send only a few links an hour, and each works for
            1 hour.
          </FormAlert>
        ) : (
          <>
            {resend.status === "error" ? (
              <FormAlert tone="error" title="Couldn't send the link">
                {resend.message}
              </FormAlert>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="self-start"
              disabled={resend.status === "sending"}
              onClick={() => void onResend()}
            >
              {resend.status === "sending" ? "Sending…" : "Resend the link"}
            </Button>
          </>
        )}
        {/* The invite was used when the account was made, so a one-use link won't work for a second try. */}
        {byInvite ? (
          <p className="text-sm text-muted-foreground">
            Wrong address? An invite link usually works once, so ask the person who sent yours for a new one.
          </p>
        ) : null}
      </div>
    </AuthLayout>
  );
}
