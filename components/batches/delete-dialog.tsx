"use client";

import { useCallback, useState } from "react";

import { deleteBatchAction } from "@/app/batches/actions";
import Dialog from "@/components/ui/dialog";
import {
  DangerButton,
  DialogFooter,
  ErrorBanner,
  SecondaryButton,
} from "@/components/ui/dialog-parts";
import type { EditableBatch } from "@/components/batches/edit-dialog";
import { useDialogAction } from "@/components/ui/use-dialog-action";

interface DeleteBatchDialogProps {
  /** The batch to delete, or `null` when the dialog is closed. */
  batch: EditableBatch | null;
  /** Whether the dialog is shown. */
  open: boolean;
  /** Close without deleting (Cancel, backdrop, Escape). */
  onClose: () => void;
  /** Called after a successful delete (the list has been revalidated). */
  onDone: () => void;
}

/**
 * Confirmation dialog for deleting a batch. Controlled by the list (which owns
 * `open` and the target `batch`); the delete runs server-side via
 * `deleteBatchAction` (so `X-User-Id` stays off the client).
 *
 * The copy names the batch, the confirm button is destructive, and a failure
 * surfaces in a banner and keeps the dialog open. Deleting a batch that's
 * already gone is treated as success, so a stale row still disappears.
 *
 * The body (which owns the transient error/pending state) is mounted only while
 * there's a target batch and keyed on its id, so its state starts fresh each
 * open — a failed-delete banner can't linger into a reopen for another row.
 */
export default function DeleteBatchDialog({
  batch,
  open,
  onClose,
  onDone,
}: DeleteBatchDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Delete batch">
      {batch ? (
        <DeleteBatchBody
          key={batch.id}
          batch={batch}
          onCancel={onClose}
          onDone={onDone}
        />
      ) : null}
    </Dialog>
  );
}

function DeleteBatchBody({
  batch,
  onCancel,
  onDone,
}: {
  batch: EditableBatch;
  onCancel: () => void;
  onDone: () => void;
}) {
  // Pending pins the dialog open and disables both buttons while the delete is
  // in flight (shared with the edit/report dialogs).
  const { pending, run } = useDialogAction();
  const [error, setError] = useState<string | null>(null);

  const onConfirm = useCallback(() => {
    run(async () => {
      const result = await deleteBatchAction(batch.id);
      if (result.ok) {
        onDone();
      } else {
        setError(result.error);
      }
    });
  }, [batch.id, onDone, run]);

  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        {error ? <ErrorBanner>{error}</ErrorBanner> : null}

        <p className="text-sm text-foreground/70">
          Delete{" "}
          <span className="font-medium text-foreground">{batch.name}</span>
          ? This permanently removes the batch and its uploaded files. This
          can&apos;t be undone.
        </p>
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onCancel} disabled={pending}>
          Cancel
        </SecondaryButton>
        <DangerButton onClick={onConfirm} disabled={pending} busy={pending}>
          {pending ? "Deleting…" : "Delete batch"}
        </DangerButton>
      </DialogFooter>
    </>
  );
}
