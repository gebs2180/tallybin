/** The purchase form, for logging a new purchase and for editing one. */
import { type SubmitEvent, useEffect, useRef, useState } from "react";
import { Form, useNavigation } from "react-router";

import { FormAlert } from "~/components/form-alert";
import { TextField, useLocalToday } from "~/components/ledger";
import { Button } from "~/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "~/components/ui/field";
import type { ClientPurchaseStatus } from "~/db/schema";
import { CARD_LABEL_HINT, LIMITS, STATUS_LABEL, STATUS_OPTIONS } from "~/lib/ledger";

export interface PurchaseFormValues {
  item: string;
  store: string;
  cost: string;
  card: string;
  boughtOn: string;
  status: ClientPurchaseStatus;
  returnBy: string;
  returnedOn: string;
}

export interface PurchaseFormResult {
  ok: boolean;
  message: string | null;
  errors: Record<string, string>;
  /** Set when "Save and log another" saved: the form starts over but keeps the store, card and day. */
  savedAnother?: number;
}

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none";

/**
 * A half-typed day ("01/15/yyyy") is sent as an empty one, so an optional day would be dropped without a word. The
 * browser knows the difference: stop the save and let it point at the field.
 */
function stopOnHalfTypedDay(event: SubmitEvent<HTMLFormElement>) {
  const halfTyped = [...event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="date"]')].find(
    (input) => input.validity.badInput,
  );
  if (!halfTyped) return;
  event.preventDefault();
  halfTyped.reportValidity();
}

export function PurchaseForm({
  mode,
  initial,
  serverToday,
  cards,
  stores,
  result,
  clients,
}: {
  mode: "new" | "edit";
  initial: PurchaseFormValues & { clientId?: string };
  serverToday: string;
  cards: string[];
  stores: string[];
  result: PurchaseFormResult | undefined;
  /** Edit only: the clients the purchase can move to. */
  clients?: { id: string; label: string }[];
}) {
  const navigation = useNavigation();
  const busy = navigation.state !== "idle";
  const errors = result?.errors ?? {};
  const localToday = useLocalToday(serverToday);
  const [boughtOn, setBoughtOn] = useState(initial.boughtOn);
  const boughtOnTouched = useRef(false);
  const [status, setStatus] = useState<ClientPurchaseStatus>(initial.status);
  const itemRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  const returnByRef = useRef<HTMLInputElement>(null);

  // A new purchase defaults to the organizer's own today, not the server's.
  useEffect(() => {
    if (mode === "new" && !boughtOnTouched.current) setBoughtOn(localToday);
  }, [mode, localToday]);

  // After "Save and log another": clear what changes between items, keep the store, card and day. A status or return-by
  // day left over from the last item would be saved on the next one unnoticed. The status is state, so it is reset while
  // rendering; the other fields are the browser's, so an effect clears them.
  const savedAnother = result?.savedAnother;
  const [lastSavedAnother, setLastSavedAnother] = useState(savedAnother);
  if (savedAnother !== lastSavedAnother) {
    setLastSavedAnother(savedAnother);
    if (savedAnother) setStatus("undecided");
  }
  useEffect(() => {
    if (!savedAnother) return;
    if (itemRef.current) itemRef.current.value = "";
    if (costRef.current) costRef.current.value = "";
    if (returnByRef.current) returnByRef.current.value = "";
    itemRef.current?.focus();
  }, [savedAnother]);

  return (
    <Form method="post" className="flex flex-col gap-5" noValidate onSubmit={stopOnHalfTypedDay}>
      {result?.message ? <FormAlert tone={result.ok ? "success" : "error"} title={result.message} /> : null}

      {clients ? (
        <Field data-invalid={errors.clientId ? true : undefined}>
          <FieldLabel htmlFor="purchase-client">Client</FieldLabel>
          <select id="purchase-client" name="clientId" defaultValue={initial.clientId} className={selectClass}>
            {clients.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </select>
          {errors.clientId ? <FieldError>{errors.clientId}</FieldError> : null}
        </Field>
      ) : null}

      <TextField
        ref={itemRef}
        id="purchase-item"
        name="item"
        label="Item"
        placeholder="e.g. 6 clear pantry bins"
        defaultValue={initial.item}
        required
        maxLength={LIMITS.item}
        autoComplete="off"
        error={errors.item}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          ref={costRef}
          id="purchase-cost"
          name="cost"
          label="Cost, tax included ($)"
          inputMode="decimal"
          placeholder="e.g. 89.94"
          defaultValue={initial.cost}
          required
          maxLength={14}
          autoComplete="off"
          error={errors.cost}
        />
        <TextField
          id="purchase-store"
          name="store"
          label="Store (optional)"
          list="store-options"
          defaultValue={initial.store}
          maxLength={LIMITS.store}
          autoComplete="off"
          error={errors.store}
        />
        <datalist id="store-options">
          {stores.map((store) => (
            <option key={store} value={store} />
          ))}
        </datalist>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField
          id="purchase-card"
          name="card"
          label="Card (optional)"
          list="card-options"
          defaultValue={initial.card}
          maxLength={LIMITS.cardLabel}
          autoComplete="off"
          hint={CARD_LABEL_HINT}
          error={errors.card}
        />
        <datalist id="card-options">
          {cards.map((label) => (
            <option key={label} value={label} />
          ))}
        </datalist>
        <TextField
          id="purchase-bought-on"
          name="boughtOn"
          label="Bought on"
          type="date"
          value={boughtOn}
          onChange={(event) => {
            boughtOnTouched.current = true;
            setBoughtOn(event.currentTarget.value);
          }}
          required
          error={errors.boughtOn}
        />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field data-invalid={errors.status ? true : undefined}>
          <FieldLabel htmlFor="purchase-status">Status</FieldLabel>
          <select
            id="purchase-status"
            name="status"
            value={status}
            onChange={(event) => setStatus(event.currentTarget.value as ClientPurchaseStatus)}
            aria-describedby="purchase-status-hint"
            className={selectClass}
          >
            {STATUS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {STATUS_LABEL[option]}
              </option>
            ))}
          </select>
          <FieldDescription id="purchase-status-hint">
            Some of it going back? Log two: what stays, then what goes back.
          </FieldDescription>
          {errors.status ? <FieldError>{errors.status}</FieldError> : null}
        </Field>
        <TextField
          ref={returnByRef}
          id="purchase-return-by"
          name="returnBy"
          label="Return by (optional)"
          type="date"
          defaultValue={initial.returnBy}
          error={errors.returnBy}
        />
      </div>
      {status === "returned" ? (
        <TextField
          id="purchase-returned-on"
          name="returnedOn"
          label="Returned on (optional)"
          type="date"
          defaultValue={initial.returnedOn}
          error={errors.returnedOn}
          className="sm:max-w-[50%]"
        />
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="submit" name="intent" value="save" size="lg" disabled={busy}>
          {busy ? "Saving…" : mode === "new" ? "Save purchase" : "Save changes"}
        </Button>
        {mode === "new" ? (
          <Button type="submit" name="intent" value="save-another" size="lg" variant="outline" disabled={busy}>
            Save and log another
          </Button>
        ) : null}
      </div>
    </Form>
  );
}
