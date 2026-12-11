"use client";

import { useCallback, useId, useRef, useState, useTransition } from "react";

import { createBatchAction } from "@/app/batches/actions";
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
} from "@/lib/mf-service";

/**
 * User-facing labels for the file inputs, keyed by {@link BatchFileKey} (the
 * `BATCH_FILE_FIELDS` names are the technical wire contract). Exhaustive by
 * type, so a new required file won't compile until it's labelled.
 */
const FILE_LABELS: Record<BatchFileKey, string> = {
  mzmine_annotations: "Annotations",
  mzmine_full_feature_table: "Full feature table",
  mzmine_metadata: "Metadata",
  gnps_feature_table_reformated: "Feature table (reformatted)",
  gnps_merged_results: "Merged results",
};

/** The two file groups, as cards, in display order with their headings. */
const GROUPS = [
  { id: "mzmine", title: "MZmine files" },
  { id: "gnps", title: "GNPS files" },
] as const;

/** Does a chosen filename end with the field's expected extension (e.g. `.csv`)? */
function hasExpectedExtension(filename: string, accept: string): boolean {
  return filename.toLowerCase().endsWith(accept.toLowerCase());
}

/**
 * The "New batch" trigger button plus the modal dialog that creates a batch.
 *
 * A Client Component owning the open/form state and client-side validation. The
 * modal shell comes from the shared `Dialog`; the upload runs server-side via
 * `createBatchAction`, so the `mf_service` URL and per-user header stay off the
 * browser.
 *
 * All fields are required — a Name plus five files (3 MZmine, 2 GNPS) — and each
 * file must carry its expected extension before the form submits. Server errors
 * surface in a single banner; on success the dialog closes and the list
 * revalidates. The form is mounted only while open, so it always starts blank.
 */
export default function NewBatchDialog() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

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

      <Dialog open={open} onClose={close} title="New batch">
        {/* Mounted only while open, so the form (including the un-clearable file
            inputs) starts fresh each open — no stale values carry over. */}
        {open ? <NewBatchForm onDone={close} /> : null}
      </Dialog>
    </>
  );
}

/** The batch-creation form body (everything inside the dialog shell). */
function NewBatchForm({ onDone }: { onDone: () => void }) {
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Set when the server rejects the name as taken (409), to mark it invalid and
  // focus it; cleared on edit.
  const [nameInvalid, setNameInvalid] = useState(false);
  // Which files are chosen + valid (and their size), driving the submit button,
  // the per-field hint, and the total-size guard.
  const [fileState, setFileState] = useState<
    Partial<Record<BatchFileKey, { name: string; valid: boolean; size: number }>>
  >({});
  const [name, setName] = useState("");
  const errorId = useId();

  const onFileChange = useCallback(
    (key: BatchFileKey, accept: string, file: File | undefined) => {
      setError(null);
      setFileState((prev) => {
        const next = { ...prev };
        if (!file) {
          delete next[key];
        } else {
          next[key] = {
            name: file.name,
            valid: hasExpectedExtension(file.name, accept),
            size: file.size,
          };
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
    (sum, f) => sum + (fileState[f.key]?.size ?? 0),
    0,
  );
  const tooLarge = allFilesValid && totalBytes > MAX_BATCH_UPLOAD_BYTES;
  const canSubmit =
    name.trim() !== "" && allFilesValid && !tooLarge && !isPending;

  const onSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!formRef.current || !canSubmit) return;
      const formData = new FormData(formRef.current);
      startTransition(async () => {
        const result = await createBatchAction(formData);
        if (result.ok) {
          onDone();
        } else {
          setError(result.error);
          // A duplicate name is field-level: flag the name and focus it.
          if (result.duplicate) {
            setNameInvalid(true);
            nameRef.current?.focus();
          }
        }
      });
    },
    [canSubmit, onDone],
  );

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      // Form-level error, so associate the banner with the form, not a single
      // field. (It also carries role="alert", announcing it on appearance.)
      aria-describedby={error ? errorId : undefined}
      className="flex min-h-0 flex-col"
    >
      <div className="flex flex-col gap-5 overflow-y-auto px-6 py-5">
        {error ? <ErrorBanner id={errorId}>{error}</ErrorBanner> : null}
        {tooLarge ? (
          <ErrorBanner>
            The selected files total more than {MAX_BATCH_UPLOAD_LABEL}. Please
            upload a smaller batch.
          </ErrorBanner>
        ) : null}

        <NameField
          ref={nameRef}
          value={name}
          invalid={nameInvalid}
          // Lock the inputs during the (multi-second, large) upload so the batch
          // can't be edited out from under the in-flight request.
          disabled={isPending}
          onChange={(next) => {
            setNameInvalid(false);
            setName(next);
          }}
        />

        {GROUPS.map((group) => (
          <FileCard key={group.id} title={group.title}>
            {BATCH_FILE_FIELDS.filter((f) => f.group === group.id).map((f) => (
              <FileField
                key={f.key}
                field={f.field}
                label={FILE_LABELS[f.key]}
                accept={f.accept}
                chosen={fileState[f.key]}
                disabled={isPending}
                onChange={(file) => onFileChange(f.key, f.accept, file)}
              />
            ))}
          </FileCard>
        ))}
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onDone} disabled={isPending}>
          Cancel
        </SecondaryButton>
        <PrimaryButton type="submit" disabled={!canSubmit}>
          {isPending ? "Creating…" : "Create batch"}
        </PrimaryButton>
      </DialogFooter>
    </form>
  );
}

function NameField({
  ref,
  value,
  invalid = false,
  disabled = false,
  onChange,
}: {
  ref?: React.Ref<HTMLInputElement>;
  value: string;
  /** Marks the field invalid (e.g. the server rejected the name as a duplicate). */
  invalid?: boolean;
  /** Disable editing while the create request is in flight. */
  disabled?: boolean;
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
        // Cap length client-side (the Server Action enforces the same bound).
        maxLength={MAX_BATCH_NAME_LENGTH}
        // Focus on open; the form mounts fresh each open, so this fires every time.
        autoFocus
        aria-invalid={invalid || undefined}
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="e.g. Spring run 2026"
        className={`h-10 w-full rounded-lg border bg-background px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground/40 focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 ${
          invalid
            ? "border-danger focus-visible:border-danger"
            : "border-foreground/15 hover:border-foreground/25 focus-visible:border-foreground/25"
        }`}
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
 * line. Carries the mf_service field name; the server renames it to the expected
 * filename on upload.
 */
function FileField({
  field,
  label,
  accept,
  chosen,
  disabled = false,
  onChange,
}: {
  field: string;
  label: string;
  accept: string;
  chosen: { name: string; valid: boolean } | undefined;
  /** Disable the picker while the create request is in flight. */
  disabled?: boolean;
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
        name={field}
        type="file"
        required
        accept={accept}
        // On a wrong extension, mark invalid and tie to the hint below so screen
        // readers announce it (otherwise it's just adjacent red text).
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? hintId : undefined}
        disabled={disabled}
        onChange={(event) => onChange(event.target.files?.[0] ?? undefined)}
        className="block w-full cursor-pointer text-sm text-foreground/70 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-foreground/[.06] file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground/80 hover:file:bg-foreground/[.1] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      />
      {invalid ? (
        <span id={hintId} className="text-xs text-danger-text">
          Expected a {accept} file.
        </span>
      ) : null}
    </div>
  );
}
