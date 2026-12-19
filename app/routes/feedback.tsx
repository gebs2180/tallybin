import { gte } from "drizzle-orm";
import { data, Form, useNavigation } from "react-router";
import { z } from "zod";

import { FormAlert } from "~/components/form-alert";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/components/ui/field";
import { Textarea } from "~/components/ui/textarea";
import { ownedBy } from "~/db/owned.server";
import { feedback } from "~/db/schema";
import { getApp } from "~/lib/app-context.server";
import { requireUser } from "~/lib/auth.server";
import { feedbackEmail } from "~/lib/emails";
import { formText } from "~/lib/forms";
import { log, serializeError } from "~/lib/log.server";
import { getMailer } from "~/lib/mailer.server";
import { site } from "~/lib/site";

import type { Route } from "./+types/feedback";

export function meta(_: Route.MetaArgs) {
  return [{ title: `Feedback · ${site.name}` }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  await requireUser(request, context);
  return null;
}

const FEEDBACK_MAX = 2000;
/** At most this many messages per account a day: enough for anyone, and a cap on email to the owner. */
const FEEDBACK_PER_DAY = 10;

const FeedbackInput = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Write a sentence or two first.")
    .max(FEEDBACK_MAX, `Keep it under ${FEEDBACK_MAX} characters, or send two.`),
});

export async function action({ request, context }: Route.ActionArgs) {
  const { user } = await requireUser(request, context);
  const app = getApp(context);
  const mine = ownedBy(app.db, user.id);
  const parsed = FeedbackInput.safeParse({ body: formText(await request.formData(), "body") });
  if (!parsed.success) {
    return data({ sent: false, error: parsed.error.issues[0]?.message ?? "Check your message." }, { status: 400 });
  }
  const recent = await mine.select(
    feedback,
    { id: feedback.id },
    gte(feedback.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
  );
  if (recent.length >= FEEDBACK_PER_DAY) {
    return data({ sent: false, error: "That's a lot of messages for one day. Try again tomorrow." }, { status: 429 });
  }
  await mine.insert(feedback, { body: parsed.data.body });

  const mailer = getMailer(app);
  const message = feedbackEmail({ appName: site.name, from: user.email, body: parsed.data.body });
  app.ctx.waitUntil(
    Promise.all(app.config.adminEmails.map((to) => mailer.send({ to, ...message }))).catch((error: unknown) => {
      log.error("feedback.email.failed", { error: serializeError(error) });
    }),
  );
  return { sent: true, error: null };
}

export default function Feedback({ actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const error = actionData?.error ?? null;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 py-8 sm:py-12">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Feedback</h1>
        <p className="text-muted-foreground">
          What&apos;s wrong, missing or in your way? It goes straight to the person who builds {site.name}, who reads
          every message and may reply to your email address. Leave out clients&apos; names and card numbers.
        </p>
      </header>
      {actionData?.sent ? (
        <FormAlert tone="success" title="Thank you. Your message was sent." />
      ) : (
        <Form method="post" className="flex flex-col gap-4">
          {error ? <FormAlert tone="error" title={error} /> : null}
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="feedback-body">Your message</FieldLabel>
            <Textarea
              id="feedback-body"
              name="body"
              rows={6}
              required
              maxLength={FEEDBACK_MAX}
              aria-invalid={error ? true : undefined}
              aria-describedby="feedback-hint"
            />
            <FieldDescription id="feedback-hint">A sentence or two is plenty.</FieldDescription>
            {error ? <FieldError className="sr-only">{error}</FieldError> : null}
          </Field>
          <Button type="submit" className="self-start" disabled={navigation.state !== "idle"}>
            {navigation.state !== "idle" ? "Sending…" : "Send feedback"}
          </Button>
        </Form>
      )}
    </div>
  );
}
