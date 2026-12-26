"use client";

import { useId, useState, type ReactNode } from "react";

import Dialog from "@/components/ui/dialog";
import {
  DialogFooter,
  PrimaryButton,
  SecondaryButton,
} from "@/components/ui/dialog-parts";
import {
  generateReport,
  type ReportConfig,
} from "@/components/analysis/report-action";
import { useDialogAction } from "@/components/ui/use-dialog-action";

/**
 * The "Generate report" dialog for the batch detail page. The user picks which
 * result sheets to include (Annotations and/or Abundances) and, per sheet,
 * whether to use the filtered view plus which of its columns.
 *
 * Both sheets have the identical shape — a "Filtered" modifier (on by default)
 * followed by the sheet's columns (off by default) — so the two sections are
 * driven from one config list and rendered by one sub-component.
 *
 * Report generation isn't wired to the backend yet — {@link generateReport}
 * just logs the chosen configuration — but the dialog already runs it through
 * `useDialogAction`, so while it's in flight the button shows a spinner and
 * loading label, the checkboxes disable, and the dialog is pinned open (no
 * backdrop/Escape dismiss), exactly like the edit / delete dialogs and the
 * "Download all" button. The real export slots in behind that same boundary.
 */

/** One report section and the columns it can include (the sheet's header). */
interface ReportSectionSpec {
  id: string;
  label: string;
  columns: string[];
}

interface GenerateReportDialogProps {
  open: boolean;
  onClose: () => void;
  /** Batch id, carried into the logged payload. */
  batchId: string;
  /** Annotations sheet columns, or null when that sheet isn't available. */
  annotationsColumns: string[] | null;
  /** Abundances sheet columns, or null when that sheet isn't available. */
  abundancesColumns: string[] | null;
}

export default function GenerateReportDialog({
  open,
  onClose,
  batchId,
  annotationsColumns,
  abundancesColumns,
}: GenerateReportDialogProps) {
  const sections = toSections(annotationsColumns, abundancesColumns);

  return (
    <Dialog open={open} onClose={onClose} title="Generate report">
      {/* Mounted only while open so the selection starts at its defaults each time. */}
      {open ? (
        <ReportForm batchId={batchId} sections={sections} onClose={onClose} />
      ) : null}
    </Dialog>
  );
}

/** Build the available sections from the two column lists; a null/empty sheet is omitted. */
function toSections(
  annotationsColumns: string[] | null,
  abundancesColumns: string[] | null,
): ReportSectionSpec[] {
  const candidates: { id: string; label: string; columns: string[] | null }[] = [
    { id: "annotations", label: "Annotations", columns: annotationsColumns },
    { id: "abundances", label: "Abundances", columns: abundancesColumns },
  ];
  return candidates
    .filter(
      (c): c is ReportSectionSpec => Boolean(c.columns && c.columns.length > 0),
    )
    .map(({ id, label, columns }) => ({ id, label, columns }));
}

/** Per-section selection: the section toggle, the "Filtered" modifier, and which columns (by index) are checked. */
interface SectionState {
  selected: boolean;
  filtered: boolean;
  columns: Record<number, boolean>;
}

function ReportForm({
  batchId,
  sections,
  onClose,
}: {
  batchId: string;
  sections: ReportSectionSpec[];
  onClose: () => void;
}) {
  const [state, setState] = useState<Record<string, SectionState>>(() =>
    // "Filtered" starts on; the section and its columns start off.
    Object.fromEntries(
      sections.map((s) => [s.id, { selected: false, filtered: true, columns: {} }]),
    ),
  );

  const patch = (id: string, next: Partial<SectionState>) =>
    setState((prev) => ({ ...prev, [id]: { ...prev[id]!, ...next } }));

  const setColumn = (id: string, index: number, checked: boolean) =>
    setState((prev) => ({
      ...prev,
      [id]: { ...prev[id]!, columns: { ...prev[id]!.columns, [index]: checked } },
    }));

  const hasColumn = (id: string) =>
    Object.values(state[id]!.columns).some(Boolean);
  const selectedSections = sections.filter((s) => state[s.id]!.selected);
  // Valid when at least one section is selected AND every selected section
  // contributes at least one column. ("Filtered" is a modifier on the data, not
  // a column, so it doesn't satisfy the column requirement.)
  const canGenerate =
    selectedSections.length > 0 && selectedSections.every((s) => hasColumn(s.id));

  // Pending pins the dialog open and disables the checkboxes + buttons while the
  // report is being generated (shared with the edit/delete dialogs).
  const { pending, run } = useDialogAction();

  const handleGenerate = () => {
    const config: ReportConfig = {
      batchId,
      sections: selectedSections.map((s) => ({
        section: s.id,
        filtered: state[s.id]!.filtered,
        columns: s.columns.filter((_, index) => state[s.id]!.columns[index]),
      })),
    };
    run(async () => {
      await generateReport(config);
      onClose();
    });
  };

  return (
    <>
      <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 py-5">
        {sections.map((section) => {
          const s = state[section.id]!;
          return (
            <div
              key={section.id}
              className="flex flex-col gap-3 rounded-xl border border-foreground/[.12] p-4"
            >
              <CheckboxRow
                label={section.label}
                checked={s.selected}
                onChange={(checked) => patch(section.id, { selected: checked })}
                disabled={pending}
                emphasized
              />
              {s.selected ? (
                <div className="ml-7 flex flex-col gap-2">
                  <CheckboxRow
                    label="Filtered"
                    description={
                      <>
                        If checked, the report includes the card&apos;s{" "}
                        <span className="font-medium text-foreground/70">
                          filtered
                        </span>{" "}
                        results; if unchecked,{" "}
                        <span className="font-medium text-foreground/70">
                          all
                        </span>{" "}
                        results are exported.
                      </>
                    }
                    checked={s.filtered}
                    onChange={(checked) => patch(section.id, { filtered: checked })}
                    disabled={pending}
                  />
                  <hr className="border-t border-foreground/[.08]" />
                  {section.columns.map((column, index) => (
                    <CheckboxRow
                      key={index}
                      label={column.trim() || `Column ${index + 1}`}
                      checked={s.columns[index] === true}
                      onChange={(checked) => setColumn(section.id, index, checked)}
                      disabled={pending}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onClose} disabled={pending}>
          Cancel
        </SecondaryButton>
        <PrimaryButton
          type="button"
          onClick={handleGenerate}
          disabled={!canGenerate || pending}
          busy={pending}
        >
          {pending ? "Generating…" : "Generate report"}
        </PrimaryButton>
      </DialogFooter>
    </>
  );
}

/**
 * A labelled checkbox row, styled to match the sheet-table filter checkboxes.
 * An optional `description` renders as a muted hint below the label — the same
 * style as the per-column filter's hints — and is tied to the input via
 * `aria-describedby`.
 */
function CheckboxRow({
  label,
  checked,
  onChange,
  emphasized = false,
  disabled = false,
  description,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  emphasized?: boolean;
  disabled?: boolean;
  description?: ReactNode;
}) {
  const id = useId();
  const hintId = useId();
  const described = description !== undefined;
  return (
    <div
      className={`flex gap-3 ${described ? "items-start" : "items-center"} ${
        disabled ? "opacity-60" : ""
      }`}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-describedby={described ? hintId : undefined}
        onChange={(event) => onChange(event.target.checked)}
        className={`h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed ${
          described ? "mt-0.5" : ""
        }`}
      />
      <div className="flex flex-col">
        <label
          htmlFor={id}
          className={`text-sm ${disabled ? "cursor-not-allowed" : "cursor-pointer"} ${
            emphasized ? "font-medium text-foreground" : "text-foreground/80"
          }`}
        >
          {label}
        </label>
        {described ? (
          <span id={hintId} className="text-xs text-foreground/50">
            {description}
          </span>
        ) : null}
      </div>
    </div>
  );
}
