"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { renameBatchAction } from "@/app/batches/actions";
import Dialog from "@/components/ui/dialog";
import {
  DialogFooter,
  ErrorBanner,
  PrimaryButton,
  SecondaryButton,
} from "@/components/ui/dialog-parts";
import { useDialogAction } from "@/components/ui/use-dialog-action";
import { MAX_BATCH_NAME_LENGTH } from "@/lib/mf-service";

/** The batch being edited — only the id (to target the endpoint) and current name. */
export interface EditableBatch {
  id: string;
  name: string;
}

interface EditBatchDialogProps {
  /** The batch to rename, or `null` when the dialog is closed. */
  batch: EditableBatch | null;
  /** Whether the dialog is shown. */
  open: boolean;
  /** Close without saving (Cancel, backdrop, Escape). */
  onClose: () => void;
  /** Called after a successful rename (the list has been revalidated). */
  onDone: () => void;
}

/**
 * Dialog to rename a batch (name is the only editable field). Controlled by the
 * list (which owns `open` and the target `batch`); the rename runs server-side
 * via `renameBatchAction` (so `X-User-Id` stays off the client).
 *
 * The name is prefilled and required; a failure surfaces in a banner and keeps
 * the dialog open, success closes it and revalidates the list. Keyed on the
 * batch id so switching which row is edited resets the field.
 */
export default function EditBatchDialog({
  batch,
  open,
  onClose,
  onDone,
}: EditBatchDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Edit batch">
      {batch ? (
        <EditBatchForm
          key={batch.id}
          batch={batch}
          onCancel={onClose}
          onDone={onDone}
        />
      ) : null}
    </Dialog>
  );
}

function EditBatchForm({
  batch,
  onCancel,
  onDone,
}: {
  batch: EditableBatch;
  onCancel: () => void;
  onDone: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(batch.name);
  // Pending pins the dialog open and disables the field + buttons while the
  // rename is in flight (shared with the delete/report dialogs).
  const { pending, run } = useDialogAction();
  const [error, setError] = useState<string | null>(null);
  // Set when the server rejects the name as already taken (409); cleared on edit.
  const [nameInvalid, setNameInvalid] = useState(false);
  const nameId = useId();
  const errorId = useId();

  const trimmed = name.trim();
  // Submittable when the name is non-empty and differs from the current one
  // (renaming to the same value is a no-op).
  const canSubmit = trimmed !== "" && trimmed !== batch.name && !pending;

  // A duplicate name is field-level: once flagged, return focus to the field.
  // Deferred to an effect (not done inline on the result) because the field is
  // `disabled` while pending — `.focus()` no-ops on a disabled element, so we
  // gate on `!pending` and depend on it too, focusing in whichever commit
  // re-enables the field (whether pending clears with or after the flag is set).
  useEffect(() => {
    if (nameInvalid && !pending) nameRef.current?.focus();
  }, [nameInvalid, pending]);

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!formRef.current || !canSubmit) return;
      const formData = new FormData(formRef.current);
      run(async () => {
        const result = await renameBatchAction(batch.id, formData);
        if (result.ok) {
          onDone();
        } else {
          setError(result.error);
          if (result.duplicate) setNameInvalid(true);
        }
      });
    },
    [batch.id, canSubmit, onDone, run],
  );

  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex min-h-0 flex-col">
      <div className="flex flex-col gap-5 overflow-y-auto px-6 py-5">
        {error ? <ErrorBanner id={errorId}>{error}</ErrorBanner> : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={nameId}
            className="text-sm font-medium text-foreground"
          >
            Name
          </label>
          <input
            ref={nameRef}
            id={nameId}
            name="name"
            type="text"
            required
            maxLength={MAX_BATCH_NAME_LENGTH}
            autoFocus
            // Disabled while the rename is in flight, like the "Download all"
            // button disables for the duration of its request.
            disabled={pending}
            value={name}
            // Tie the banner to this field when shown (it also has role="alert",
            // announcing it on appearance).
            aria-describedby={error ? errorId : undefined}
            aria-invalid={nameInvalid || undefined}
            onChange={(event) => {
              setError(null);
              setNameInvalid(false);
              setName(event.target.value);
            }}
            className={`h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground/40 focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60 ${
              nameInvalid
                ? "border-danger focus-visible:border-danger"
                : "border-foreground/15 hover:border-foreground/25 focus-visible:border-foreground/25"
            }`}
          />
        </div>
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onCancel} disabled={pending}>
          Cancel
        </SecondaryButton>
        <PrimaryButton type="submit" disabled={!canSubmit} busy={pending}>
          {pending ? "Saving…" : "Edit batch"}
        </PrimaryButton>
      </DialogFooter>
    </form>
  );
}
