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
 */
export default function DeleteBatchDialog({
  batch,
  open,
  onClose,
  onDone,
}: DeleteBatchDialogProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const onConfirm = useCallback(() => {
    if (!batch) return;
    startTransition(async () => {
      const result = await deleteBatchAction(batch.id);
      if (result.ok) {
        onDone();
      } else {
        setError(result.error ?? "Couldn't delete the batch. Please try again.");
      }
    });
  }, [batch, onDone]);

  // Clear any prior error when the dialog is (re)opened for a batch.
  const handleClose = useCallback(() => {
    setError(null);
    onClose();
  }, [onClose]);

  return (
    <Dialog open={open} onClose={handleClose} title="Delete batch">
      <div className="flex flex-col gap-5 px-6 py-5">
        {error ? <ErrorBanner>{error}</ErrorBanner> : null}

        <p className="text-sm text-foreground/70">
          Delete{" "}
          <span className="font-medium text-foreground">
            {batch?.name ?? "this batch"}
          </span>
          ? This permanently removes the batch and its uploaded files. This
          can&apos;t be undone.
        </p>
      </div>

      <DialogFooter>
        <SecondaryButton onClick={handleClose} disabled={isPending}>
          Cancel
        </SecondaryButton>
        <DangerButton onClick={onConfirm} disabled={isPending}>
          {isPending ? "Deleting…" : "Delete batch"}
        </DangerButton>
      </DialogFooter>
    </Dialog>
  );
}
