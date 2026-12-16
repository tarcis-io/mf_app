"use client";

import { useCallback, useId, useRef, useState } from "react";

import BatchCreateProgress from "@/components/batch-create-progress";
import Dialog from "@/components/dialog";
import {
  DialogFooter,
  ErrorBanner,
  PrimaryButton,
  SecondaryButton,
} from "@/components/dialog-parts";
import {
  BATCH_FILE_FIELDS,
  MAX_BATCH_NAME_LENGTH,
  MAX_BATCH_UPLOAD_BYTES,
  MAX_BATCH_UPLOAD_LABEL,
  type BatchFileKey,
  type BatchFiles,
} from "@/lib/mf-service";

/**
 * User-facing labels for the file inputs, keyed by {@link BatchFileKey} (the
 * `BATCH_FILE_FIELDS` filenames are the technical wire contract). Exhaustive by
 * type, so a new required file won't compile until it's labelled.
 */
const FILE_LABELS: Record<BatchFileKey, string> = {
  mzmine_full_feature_table: "Full feature table",
  gnps_feature_table_reformated: "Feature table (reformatted)",
  gnps_merged_results: "Merged results",
  metadata: "Metadata",
  annotations: "Annotations",
};

/**
 * The file groups, as cards, in display order with their headings — one per
 * `group` in {@link BATCH_FILE_FIELDS}: the two tool exports (MZmine, GNPS) and
 * the files you supply yourself (Custom).
 */
const GROUPS = [
  { id: "mzmine", title: "MZmine files" },
  { id: "gnps", title: "GNPS files" },
  { id: "custom", title: "Custom files" },
] as const;

/** Does a chosen filename end with the field's expected extension (e.g. `.csv`)? */
function hasExpectedExtension(filename: string, accept: string): boolean {
  return filename.toLowerCase().endsWith(accept.toLowerCase());
}

/**
 * The "New batch" trigger button plus the modal dialog that creates a batch.
 *
 * Two phases inside the shared `Dialog`: a **form** (name + five file pickers,
 * with client-side validation) and, once the user clicks Create, an **upload
 * progress** view (`BatchCreateProgress`) that runs the three-step create flow —
 * create the batch, PUT each file straight to its signed Cloud Storage URL, then
 * confirm — showing a live per-file bar instead of a frozen disabled form. On
 * success the dialog closes and the list revalidates. Both phases are mounted
 * only while open, so everything starts fresh each time.
 */
export default function NewBatchDialog() {
  const [open, setOpen] = useState(false);
  // The validated name + files once the form is submitted; non-null means we're
  // in the upload phase. Lifted here (not inside the body) so it also drives the
  // dialog's `dismissable` flag.
  const [submission, setSubmission] = useState<Submission | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setSubmission(null);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-background outline-none transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
      >
        <span aria-hidden="true" className="text-base leading-none">
          +
        </span>
        New
      </button>

      <Dialog
        open={open}
        onClose={close}
        title="New batch"
        // While uploading, pin the dialog open: a stray backdrop click or Escape
        // must not tear down an in-flight create. The form phase stays dismissable.
        dismissable={submission === null}
      >
        {/* Mounted only while open, so the form (including the un-clearable file
            inputs) starts fresh each open — no stale values carry over. */}
        {open ? (
          submission ? (
            <BatchCreateProgress
              name={submission.name}
              files={submission.files}
              onDone={close}
              onCancel={close}
            />
          ) : (
            <NewBatchForm onSubmit={setSubmission} onCancel={close} />
          )
        ) : null}
      </Dialog>
    </>
  );
}

/** What the form phase hands to the progress phase: the validated name + the five files. */
interface Submission {
  name: string;
  files: BatchFiles;
}

/**
 * The batch-creation form: a name plus five file pickers (3 MZmine, 2 GNPS). All
 * are required and each file must carry its expected extension before Create
 * enables. It does no network itself — on submit it hands the validated name and
 * the chosen `File` objects up to `onSubmit`, which starts the upload phase.
 */
function NewBatchForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (submission: Submission) => void;
  onCancel: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  // The chosen File per slot, plus whether its extension is valid — the real
  // File objects (not just metadata) because the upload phase PUTs their bytes.
  const [fileState, setFileState] = useState<
    Partial<Record<BatchFileKey, { file: File; valid: boolean }>>
  >({});
  const [name, setName] = useState("");
  const errorId = useId();

  const onFileChange = useCallback(
    (key: BatchFileKey, accept: string, file: File | undefined) => {
      setFileState((prev) => {
        const next = { ...prev };
        if (!file) {
          delete next[key];
        } else {
          next[key] = { file, valid: hasExpectedExtension(file.name, accept) };
        }
        return next;
      });
    },
    [],
  );

  // Submittable only with a name, every file chosen + valid-extension, and the
  // combined size within the cap.
  const allFilesValid = BATCH_FILE_FIELDS.every(
    (f) => fileState[f.key]?.valid === true,
  );
  // Gate the size check on all files being chosen, so we don't warn mid-selection.
  const totalBytes = BATCH_FILE_FIELDS.reduce(
    (sum, f) => sum + (fileState[f.key]?.file.size ?? 0),
    0,
  );
  const tooLarge = allFilesValid && totalBytes > MAX_BATCH_UPLOAD_BYTES;
  const canSubmit = name.trim() !== "" && allFilesValid && !tooLarge;

  const handleSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!canSubmit) return;
      // Every slot is filled (allFilesValid), so assemble the complete BatchFiles.
      const files = Object.fromEntries(
        BATCH_FILE_FIELDS.map((f) => [f.key, fileState[f.key]!.file]),
      ) as BatchFiles;
      onSubmit({ name: name.trim(), files });
    },
    [canSubmit, name, fileState, onSubmit],
  );

  return (
    <form
      onSubmit={handleSubmit}
      aria-describedby={tooLarge ? errorId : undefined}
      className="flex min-h-0 flex-col"
    >
      <div className="flex flex-col gap-5 overflow-y-auto px-6 py-5">
        {tooLarge ? (
          <ErrorBanner id={errorId}>
            The selected files total more than {MAX_BATCH_UPLOAD_LABEL}. Please
            upload a smaller batch.
          </ErrorBanner>
        ) : null}

        <NameField
          ref={nameRef}
          value={name}
          onChange={setName}
        />

        {GROUPS.map((group) => (
          <FileCard key={group.id} title={group.title}>
            {BATCH_FILE_FIELDS.filter((f) => f.group === group.id).map((f) => (
              <FileField
                key={f.key}
                label={FILE_LABELS[f.key]}
                accept={f.accept}
                chosen={fileState[f.key]}
                onChange={(file) => onFileChange(f.key, f.accept, file)}
              />
            ))}
          </FileCard>
        ))}
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onCancel}>Cancel</SecondaryButton>
        <PrimaryButton type="submit" disabled={!canSubmit}>
          Create batch
        </PrimaryButton>
      </DialogFooter>
    </form>
  );
}

function NameField({
  ref,
  value,
  onChange,
}: {
  ref?: React.Ref<HTMLInputElement>;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        Name
      </label>
      <input
        ref={ref}
        id={id}
        name="name"
        type="text"
        required
        maxLength={MAX_BATCH_NAME_LENGTH}
        // Focus on open; the form mounts fresh each open, so this fires every time.
        autoFocus
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="e.g. Spring run 2026"
        className="h-10 w-full rounded-lg border border-foreground/15 bg-background px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground/40 hover:border-foreground/25 focus-visible:border-foreground/25 focus-visible:ring-2 focus-visible:ring-primary"
      />
    </div>
  );
}

function FileCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-xl border border-foreground/[.12] p-4">
      <legend className="px-1 text-xs font-semibold tracking-tight text-foreground/70">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

/**
 * One required file input: label, native picker, and a wrong-extension warning
 * line. Reports the chosen `File` up to the form, which keeps the bytes for the
 * upload phase — this input is not part of any form submission itself.
 */
function FileField({
  label,
  accept,
  chosen,
  onChange,
}: {
  label: string;
  accept: string;
  chosen: { file: File; valid: boolean } | undefined;
  onChange: (file: File | undefined) => void;
}) {
  const id = useId();
  const hintId = useId();
  const invalid = chosen !== undefined && !chosen.valid;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm text-foreground/80">
        {label}
        <span className="ml-1 text-foreground/40">({accept})</span>
      </label>
      <input
        id={id}
        type="file"
        required
        accept={accept}
        // On a wrong extension, mark invalid and tie to the hint below so screen
        // readers announce it (otherwise it's just adjacent red text).
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hintId : undefined}
        onChange={(event) => onChange(event.target.files?.[0] ?? undefined)}
        className="block w-full cursor-pointer text-sm text-foreground/70 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-foreground/[.06] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground/80 hover:file:bg-foreground/[.1] focus-visible:outline-none"
      />
      {invalid ? (
        <span id={hintId} className="text-xs text-danger-text">
          Expected a {accept} file.
        </span>
      ) : null}
    </div>
  );
}
