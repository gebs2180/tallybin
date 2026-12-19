/** Small pieces the ledger pages share. */
import { useSyncExternalStore } from "react";

import { Field, FieldDescription, FieldError, FieldLabel } from "~/components/ui/field";
import { Input } from "~/components/ui/input";

const noSubscription = () => () => undefined;

function deviceDay(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The device's own calendar day, "YYYY-MM-DD"; `fallback` (the server's) while rendering on the server. */
export function useLocalToday(fallback: string): string {
  return useSyncExternalStore(noSubscription, deviceDay, () => fallback);
}

/** Sends the device's day with a form, so "returned on" and "invoiced on" are the organizer's day, not UTC's. */
export function LocalTodayInput({ fallback }: { fallback: string }) {
  return <input type="hidden" name="today" value={useLocalToday(fallback)} />;
}

/** A labelled text field with its hint and error wired to it. */
export function TextField({
  id,
  name,
  label,
  error,
  hint,
  className,
  ...input
}: {
  id: string;
  name: string;
  label: string;
  error?: string | undefined;
  hint?: string;
  className?: string;
} & Omit<React.ComponentProps<typeof Input>, "id" | "name">) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return (
    <Field data-invalid={error ? true : undefined} className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...input}
      />
      {hint ? <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription> : null}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </Field>
  );
}
