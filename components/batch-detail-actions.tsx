"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import DeleteBatchDialog from "@/components/delete-batch-dialog";
import EditBatchDialog, {
  type EditableBatch,
} from "@/components/edit-batch-dialog";

/**
 * The Edit and Delete actions for the batch **detail** page (`/batches/[id]`),
 * reusing the exact same dialogs as the list so behaviour and copy can't drift.
 *
 * A Client Component because the dialogs are interactive; it's handed only the
 * id + name the dialogs need (the page stays a Server Component that reads the
 * session and fetches the batch). Edit's `onDone` just closes — the rename's
 * `revalidatePath` refreshes this page's server data in place. Delete, however,
 * removes the batch this page is *about*, so on success it navigates back to
 * `/batches` rather than leaving the user on a page that would now 404.
 */
export default function BatchDetailActions({ batch }: { batch: EditableBatch }) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const closeEdit = useCallback(() => setEditOpen(false), []);
  const closeDelete = useCallback(() => setDeleteOpen(false), []);

  // After a successful delete the batch is gone, so this detail route no longer
  // resolves — send the user to the list (which has already been revalidated by
  // the delete action). `push`, not `replace`: Back then lands on the list too,
  // not on a now-404 detail URL.
  const onDeleted = useCallback(() => {
    setDeleteOpen(false);
    router.push("/batches");
  }, [router]);

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setEditOpen(true)}
        className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-foreground/15 px-3 text-sm font-medium text-foreground/80 outline-none transition-colors hover:border-foreground/25 hover:bg-foreground/[.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
      >
        Edit
      </button>
      <button
        type="button"
        onClick={() => setDeleteOpen(true)}
        className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg border border-danger/30 px-3 text-sm font-medium text-danger-text outline-none transition-colors hover:border-danger/50 hover:bg-danger/[.08] focus-visible:ring-2 focus-visible:ring-danger-strong motion-reduce:transition-none"
      >
        Delete
      </button>

      {/* Reused list dialogs. Pass `batch` only while the dialog is open so its
          keyed body unmounts on close and its transient state (a failed-action
          error banner, a half-typed name) can't linger into the next open — the
          reset trick the dialogs document relies on the batch becoming null,
          which independent `open` state alone wouldn't trigger here. */}
      <EditBatchDialog
        batch={editOpen ? batch : null}
        open={editOpen}
        onClose={closeEdit}
        onDone={closeEdit}
      />
      <DeleteBatchDialog
        batch={deleteOpen ? batch : null}
        open={deleteOpen}
        onClose={closeDelete}
        onDone={onDeleted}
      />
    </div>
  );
}
