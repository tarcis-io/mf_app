"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  createBatchAction,
  completeBatchAction,
  deleteBatchAction,
} from "@/app/batches/actions";
import { DialogFooter, ErrorBanner, PrimaryButton, SecondaryButton } from "@/components/ui/dialog-parts";
import {
  BATCH_FILE_FIELDS,
  type BatchFilename,
  type BatchFiles,
} from "@/lib/mf-service";
import { uploadToSignedUrl } from "@/lib/batches/upload-to-signed-url";

/**
 * The create flow has three visible stages — create the batch (get the signed
 * URLs), upload the five files, confirm — so the progress UI narrates them in
 * order. `done` is the terminal success state (the dialog closes on it).
 */
type Phase = "creating" | "uploading" | "completing" | "done";

/** Per-file upload state driving each row: queued → uploading (with %) → done, or failed. */
type FileStatus = "pending" | "uploading" | "done" | "error";

interface FileRow {
  /** Canonical filename (the label shown and the `upload_urls` key). */
  filename: string;
  status: FileStatus;
  /** Upload progress 0–1; meaningful only while `status === "uploading"`. */
  fraction: number;
}

/** Initial row set: all five files queued, keyed in the display order of BATCH_FILE_FIELDS. */
function initialRows(): FileRow[] {
  return BATCH_FILE_FIELDS.map(({ filename }) => ({
    filename,
    status: "pending",
    fraction: 0,
  }));
}

interface BatchCreateProgressProps {
  /** The validated batch name from the form phase. */
  name: string;
  /** The five chosen files, keyed by {@link BatchFiles}. */
  files: BatchFiles;
  /** Called once the batch is fully created (list already revalidated); the dialog closes. */
  onDone: () => void;
  /**
   * Close the dialog after cancelling. The component first deletes the
   * half-created batch (if one exists) so it doesn't linger in `creating`, then
   * calls this.
   */
  onCancel: () => void;
}

/**
 * The upload-progress phase of the New-batch dialog: runs the three-step create
 * flow and shows it live, rather than freezing a disabled form. It creates the
 * batch, PUTs each file to its signed Cloud Storage URL with a per-file progress
 * bar, then confirms. The file bytes go straight from the browser to storage.
 *
 * On any failure it stops and shows "Try again". **Retry resumes rather than
 * restarting:** once the batch exists (step 1 succeeded), its id + signed URLs
 * are cached, so a retry after an upload/complete failure re-runs only the
 * uploads and confirmation — it does NOT create a second batch (which would 409
 * on the duplicate name). Only a failure *at* create re-attempts create. Each
 * run is guarded by a ref so a stale in-flight run can't resolve on top of a
 * newer one (e.g. rapid retry).
 */
export default function BatchCreateProgress({
  name,
  files,
  onDone,
  onCancel,
}: BatchCreateProgressProps) {
  const [phase, setPhase] = useState<Phase>("creating");
  const [rows, setRows] = useState<FileRow[]>(initialRows);
  const [error, setError] = useState<string | null>(null);
  // True while Cancel is deleting the half-created batch, so the footer can show
  // a "Cancelling…" state and not fire the delete twice.
  const [cancelling, setCancelling] = useState(false);
  // Bumped each run so a superseded run (abandoned by a retry/unmount) exits
  // instead of writing state. Also lets the abort controller target one run.
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // The created batch + its signed URLs, cached once step 1 succeeds so a retry
  // resumes the upload instead of creating the batch again. Null until created.
  const createdRef = useRef<{
    batchId: string;
    uploadUrls: Record<BatchFilename, string>;
  } | null>(null);
  // Filenames already uploaded, so a retry skips them and resumes with the ones
  // that didn't finish. A ref (not state) — it only gates the loop, and the
  // per-row "Done" status already drives the visible UI.
  const doneRef = useRef<Set<string>>(new Set());

  const setRow = useCallback(
    (filename: string, patch: Partial<FileRow>) => {
      setRows((prev) =>
        prev.map((row) => (row.filename === filename ? { ...row, ...patch } : row)),
      );
    },
    [],
  );

  const run = useCallback(async () => {
    const runId = ++runIdRef.current;
    const abort = new AbortController();
    abortRef.current = abort;
    const superseded = () => runId !== runIdRef.current;

    // Step 1: create the batch — but only if we haven't already. A retry after
    // the batch exists reuses it (recreating would 409 on the duplicate name).
    if (!createdRef.current) {
      setPhase("creating");
      const created = await createBatchAction(name);
      if (superseded()) return;
      if (!created.ok) {
        setError(created.error);
        return;
      }
      createdRef.current = {
        batchId: created.batchId,
        uploadUrls: created.uploadUrls,
      };
    }
    const { batchId, uploadUrls } = createdRef.current;

    // Step 2: PUT each file to its signed URL, updating its row as it goes. Done
    // sequentially so progress reads clearly and we stop at the first failure.
    // Already-done rows (from a prior attempt) are skipped so a retry picks up
    // where it left off.
    setPhase("uploading");
    for (const { key, filename } of BATCH_FILE_FIELDS) {
      if (doneRef.current.has(filename)) continue;
      const url = uploadUrls[filename];
      setRow(filename, { status: "uploading", fraction: 0 });
      try {
        await uploadToSignedUrl(url, files[key], {
          signal: abort.signal,
          onProgress: ({ fraction }) => {
            if (!superseded()) setRow(filename, { fraction });
          },
        });
      } catch {
        if (superseded() || abort.signal.aborted) return;
        setRow(filename, { status: "error" });
        setError(`Couldn't upload ${filename}. Please try again.`);
        return;
      }
      if (superseded()) return;
      doneRef.current.add(filename);
      setRow(filename, { status: "done", fraction: 1 });
    }

    // Step 3: confirm. mf_service verifies all five are present and flips the
    // batch to `created`, then the action revalidates the list.
    setPhase("completing");
    const completed = await completeBatchAction(batchId);
    if (superseded()) return;
    if (!completed.ok) {
      setError(completed.error);
      return;
    }

    setPhase("done");
    onDone();
  }, [name, files, onDone, setRow]);

  // Clear the error, then drive the flow (resuming from the cached batch + any
  // files already uploaded). Kept out of the effect body — which calls it in a
  // microtask — to avoid a synchronous setState-in-effect. On a true first run
  // the rows are already the initial "pending" set from useState.
  const resetAndRun = useCallback(() => {
    setError(null);
    void run();
  }, [run]);

  // Cancel after a failure: if a batch was already created, delete it so it
  // doesn't linger forever in `creating` (mf_service would otherwise sweep it to
  // `error` on timeout). Supersede the run first so no late upload callback
  // resurrects state, delete best-effort (a failure here still closes — the
  // timeout sweep is the backstop), then close. If create never succeeded,
  // there's nothing to delete — just close.
  const handleCancel = useCallback(async () => {
    runIdRef.current++;
    abortRef.current?.abort();
    const created = createdRef.current;
    if (created) {
      setCancelling(true);
      try {
        await deleteBatchAction(created.batchId);
      } catch (err) {
        console.error("BatchCreateProgress: failed to delete cancelled batch", err);
      }
    }
    onCancel();
  }, [onCancel]);

  // Kick off the flow on mount; abort any in-flight upload on unmount (and mark
  // the run superseded so its late callbacks no-op). The microtask defers the
  // reset's setState out of the effect body.
  useEffect(() => {
    queueMicrotask(resetAndRun);
    // Alias the refs so the cleanup doesn't read `.current` off the ref
    // identifiers directly (the exhaustive-deps lint flags that, as the current
    // value may differ at cleanup time — which is exactly what we want here: bump
    // the latest run id to supersede it, and abort whatever upload is live).
    const runIds = runIdRef;
    const aborter = abortRef;
    return () => {
      runIds.current++;
      aborter.current?.abort();
    };
  }, [resetAndRun]);

  const failed = error !== null;

  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        {failed ? <ErrorBanner>{error}</ErrorBanner> : null}

        <div>
          <p className="text-sm font-medium text-foreground">{heading(phase, failed)}</p>
          <p className="mt-1 text-xs text-foreground/50">
            Creating <span className="font-medium text-foreground/70">{name}</span>.
          </p>
        </div>

        <ul
          aria-label="Upload progress"
          className="flex flex-col divide-y divide-foreground/[.08]"
        >
          {rows.map((row) => (
            <li key={row.filename} className="flex flex-col gap-1.5 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="truncate font-mono text-xs text-foreground/70">
                  {row.filename}
                </span>
                <StatusLabel row={row} />
              </div>
              <ProgressBar row={row} />
            </li>
          ))}
        </ul>
      </div>

      {/* No footer while the flow runs — the dialog is pinned open and there's
          nothing to do but wait. Only a failure surfaces actions: Cancel (delete
          the half-created batch, then close) and Try again (resume where it
          stopped). Both lock while the cancel-delete is in flight. */}
      {failed ? (
        <DialogFooter>
          <SecondaryButton onClick={() => void handleCancel()} disabled={cancelling}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </SecondaryButton>
          <PrimaryButton
            type="button"
            onClick={() => void resetAndRun()}
            disabled={cancelling}
          >
            Try again
          </PrimaryButton>
        </DialogFooter>
      ) : null}
    </>
  );
}

/** The status heading above the file rows. A failure wins over any phase. */
function heading(phase: Phase, failed: boolean): string {
  if (failed) return "Upload stopped";
  if (phase === "creating") return "Creating batch…";
  if (phase === "completing") return "Finishing up…";
  return "Uploading files…";
}

/** The right-side status text for one file row. */
function StatusLabel({ row }: { row: FileRow }) {
  if (row.status === "done") {
    return <span className="text-xs font-medium text-primary">Done</span>;
  }
  if (row.status === "error") {
    return <span className="text-xs font-medium text-danger-text">Failed</span>;
  }
  if (row.status === "uploading") {
    return (
      <span className="text-xs tabular-nums text-foreground/60">
        {Math.round(row.fraction * 100)}%
      </span>
    );
  }
  return <span className="text-xs text-foreground/40">Waiting</span>;
}

/** A thin progress bar; fills with the upload fraction, greys when done, reddens on failure. */
function ProgressBar({ row }: { row: FileRow }) {
  const pct = row.status === "done" ? 100 : Math.round(row.fraction * 100);
  const color = row.status === "error" ? "bg-danger-strong" : "bg-primary";
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[.08]"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={row.filename}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${color}`}
        style={{ width: `${row.status === "error" ? 100 : pct}%` }}
      />
    </div>
  );
}
