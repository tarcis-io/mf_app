"use client";

import { useCallback, useState, useTransition } from "react";

import { deleteBatchAction } from "@/app/batches/actions";
import Dialog from "@/components/dialog";
import {
  DangerButton,
  DialogFooter,
  ErrorBanner,
  SecondaryButton,
} from "@/components/dialog-parts";
import type { EditableBatch } from "@/components/edit-batch-dialog";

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
 * `open` and the target `batch`). The modal shell comes from the shared
 * `Dialog`; the delete runs server-side via `deleteBatchAction` (so `X-User-Id`
 * stays off the client).
 *
 * The copy names the batch so the user confirms the right one. The confirm
 * button is styled destructively. A failure surfaces in a banner and keeps the
 * dialog open; on success it closes and the list revalidates. Deleting a batch
 * that's already gone is treated as success by the action, so a stale row still
 * disappears.
 *
 * The confirmation body (which owns the transient error/pending state) is
 * mounted only while there's a target batch and keyed on its id — so, like the
 * edit/new dialogs, its state is created fresh on each open and discarded on
 * close. A failed-delete banner therefore can't linger into a reopen for another
 * row, with no manual reset needed.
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
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onConfirm = useCallback(() => {
    startTransition(async () => {
      const result = await deleteBatchAction(batch.id);
      if (result.ok) {
        onDone();
      } else {
        setError(result.error);
      }
    });
  }, [batch.id, onDone]);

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
        <SecondaryButton onClick={onCancel} disabled={isPending}>
          Cancel
        </SecondaryButton>
        <DangerButton onClick={onConfirm} disabled={isPending}>
          {isPending ? "Deleting…" : "Delete batch"}
        </DangerButton>
      </DialogFooter>
    </>
  );
}
