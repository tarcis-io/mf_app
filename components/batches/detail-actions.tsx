"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";

import { SECONDARY_SURFACE } from "@/components/ui/button-styles";
import DeleteBatchDialog from "@/components/batches/delete-dialog";
import EditBatchDialog, {
  type EditableBatch,
} from "@/components/batches/edit-dialog";
import GenerateReportDialog from "@/components/analysis/report-dialog";

/**
 * The Generate-report, Edit, and Delete actions for the batch **detail** page
 * (`/batches/[id]`). Edit/Delete reuse the exact same dialogs as the list so
 * behaviour and copy can't drift.
 *
 * A Client Component because the dialogs are interactive; the page (a Server
 * Component) hands it the id + name the Edit/Delete dialogs need, plus the
 * result-sheet columns the report dialog offers. Edit's `onDone` just closes —
 * the rename's `revalidatePath` refreshes this page's server data in place.
 * Delete, however, removes the batch this page is *about*, so on success it
 * navigates back to `/batches` rather than leaving the user on a page that would
 * now 404.
 *
 * "Generate report" stays in place but is disabled until the batch has results
 * to report on; the dialog itself only offers the sheets that are available.
 */
export default function BatchDetailActions({
  batch,
  annotationsColumns = null,
  abundancesColumns = null,
}: {
  batch: EditableBatch;
  /** Annotations sheet columns for the report dialog; null when unavailable. */
  annotationsColumns?: string[] | null;
  /** Abundances sheet columns for the report dialog; null when unavailable. */
  abundancesColumns?: string[] | null;
}) {
  const router = useRouter();
  const [reportOpen, setReportOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const closeReport = useCallback(() => setReportOpen(false), []);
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

  // The report needs at least one results sheet; without one there's nothing to
  // report on, so the button stays (consistent placement) but disabled.
  const hasReport = Boolean(
    annotationsColumns?.length || abundancesColumns?.length,
  );

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => setReportOpen(true)}
        disabled={!hasReport}
        title={
          hasReport
            ? "Generate a report from this batch's results"
            : "Available once the batch has processed results"
        }
        className={`inline-flex h-9 cursor-pointer items-center justify-center rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none ${SECONDARY_SURFACE}`}
      >
        Generate report
      </button>
      <button
        type="button"
        onClick={() => setEditOpen(true)}
        className={`inline-flex h-9 cursor-pointer items-center justify-center rounded-lg px-3 text-sm font-medium motion-reduce:transition-none ${SECONDARY_SURFACE}`}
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

      <GenerateReportDialog
        open={reportOpen}
        onClose={closeReport}
        batchId={batch.id}
        annotationsColumns={annotationsColumns}
        abundancesColumns={abundancesColumns}
      />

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
