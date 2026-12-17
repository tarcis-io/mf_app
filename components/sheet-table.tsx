"use client";

import { useId, useMemo, useState } from "react";

import Dialog from "@/components/dialog";
import { DialogFooter, PrimaryButton, SecondaryButton } from "@/components/dialog-parts";

/**
 * The filters a single column can have. One for now — hide rows whose cell in
 * this column is empty — but shaped as an object so more can be added without
 * touching the row-matching or dialog wiring.
 */
interface ColumnFilter {
  /** Keep only rows whose cell in this column has a value (non-empty). */
  nonEmpty: boolean;
}

/** A column's display name, or a positional fallback when the header cell is blank. */
function columnLabel(header: string[], index: number): string {
  const name = header[index]?.trim();
  return name ? name : `Column ${index + 1}`;
}

/** Whether a cell counts as having a value (non-empty after trimming). */
function hasValue(cell: string | undefined): boolean {
  return (cell ?? "").trim() !== "";
}

interface SheetTableProps {
  /** Column headers, in sheet order. */
  header: string[];
  /** Data rows, each already normalized to `header.length` cells. */
  rows: string[][];
  /** Note shown when the sheet has columns but no data rows at all. */
  noRowsText: string;
}

/**
 * The interactive worksheet table used by the detail-page sheet cards
 * (Annotations, Abundances) via {@link SheetTableCard}. The data is read
 * server-side; this client island adds per-column filtering: each header carries
 * a filter button that opens a small dialog, and active filters combine (a row
 * shows only if it passes every column's filter). The one filter today keeps
 * rows whose cell in that column is non-empty.
 */
export default function SheetTable({ header, rows, noRowsText }: SheetTableProps) {
  // Per-column filters, keyed by column index; a column is absent until it has
  // an active filter (so `Object.keys(filters)` is exactly the filtered columns).
  const [filters, setFilters] = useState<Record<number, ColumnFilter>>({});
  // The column whose filter dialog is open, or null when none is.
  const [openColumn, setOpenColumn] = useState<number | null>(null);

  const activeColumns = Object.keys(filters).length;

  const filtered = useMemo(() => {
    const columns = Object.entries(filters)
      .filter(([, f]) => f.nonEmpty)
      .map(([col]) => Number(col));
    if (columns.length === 0) return rows;
    // AND across columns: a row survives only if every filtered column has a value.
    return rows.filter((row) => columns.every((col) => hasValue(row[col])));
  }, [rows, filters]);

  const setColumnFilter = (col: number, next: ColumnFilter) => {
    setFilters((prev) => {
      const copy = { ...prev };
      // Drop the key entirely when nothing is active, so the "no filters" fast
      // path and the active-column count stay accurate.
      if (next.nonEmpty) {
        copy[col] = next;
      } else {
        delete copy[col];
      }
      return copy;
    });
  };

  return (
    <>
      <div className="overflow-auto rounded-lg border border-foreground/[.08]">
        {/* Bounded height + sticky header so a long/wide file scrolls inside the
            card instead of growing the page. */}
        <div className="max-h-96">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-foreground/[.08]">
                {header.map((cell, i) => (
                  <th
                    key={i}
                    scope="col"
                    className="sticky top-0 z-10 whitespace-nowrap bg-background px-3 py-2 font-semibold text-foreground/80"
                  >
                    <span className="flex items-center gap-1.5">
                      <span>{cell}</span>
                      <ColumnFilterButton
                        active={filters[i]?.nonEmpty === true}
                        columnName={columnLabel(header, i)}
                        onClick={() => setOpenColumn(i)}
                      />
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((row, r) => (
                <tr
                  key={r}
                  className="border-b border-foreground/[.06] last:border-0"
                >
                  {row.map((cell, c) => (
                    <td
                      key={c}
                      className="whitespace-nowrap px-3 py-2 text-foreground/70"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-foreground/50">{noRowsText}</p>
      ) : filtered.length === 0 ? (
        <p className="mt-3 text-sm text-foreground/50">No rows match the filters.</p>
      ) : (
        <p className="mt-3 text-xs text-foreground/40">
          {activeColumns > 0
            ? `${filtered.length} of ${rows.length} rows`
            : `${filtered.length} ${filtered.length === 1 ? "row" : "rows"}`}
        </p>
      )}

      {/* One dialog, reused for whichever column's button was clicked. Its body
          is controlled by `filters`, so it always reflects the live state. */}
      <Dialog
        open={openColumn !== null}
        onClose={() => setOpenColumn(null)}
        title={
          openColumn !== null
            ? `Filter: ${columnLabel(header, openColumn)}`
            : ""
        }
      >
        {openColumn !== null ? (
          <ColumnFilterBody
            columnName={columnLabel(header, openColumn)}
            filter={filters[openColumn] ?? { nonEmpty: false }}
            onChange={(next) => setColumnFilter(openColumn, next)}
            onDone={() => setOpenColumn(null)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

/** The per-column filter trigger in a header cell. Filled funnel when a filter is active. */
function ColumnFilterButton({
  active,
  columnName,
  onClick,
}: {
  active: boolean;
  columnName: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Filter ${columnName}`}
      aria-haspopup="dialog"
      aria-pressed={active}
      title={`Filter ${columnName}`}
      className={`inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none ${
        active
          ? "bg-primary/[.12] text-primary"
          : "text-foreground/40 hover:bg-foreground/[.06] hover:text-foreground"
      }`}
    >
      <FunnelIcon filled={active} />
    </button>
  );
}

/** Funnel glyph for the column filter button; outlined normally, filled when active. */
function FunnelIcon({ filled }: { filled: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5"
    >
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
    </svg>
  );
}

/**
 * The body of a column's filter dialog. Controlled by the parent's filter state,
 * so toggling the checkbox applies live (the table behind re-filters immediately).
 */
function ColumnFilterBody({
  columnName,
  filter,
  onChange,
  onDone,
}: {
  columnName: string;
  filter: ColumnFilter;
  onChange: (next: ColumnFilter) => void;
  onDone: () => void;
}) {
  const checkboxId = useId();
  const hintId = useId();
  return (
    <>
      <div className="flex flex-col gap-4 px-6 py-5">
        <div className="flex items-start gap-3">
          <input
            id={checkboxId}
            type="checkbox"
            checked={filter.nonEmpty}
            aria-describedby={hintId}
            onChange={(event) =>
              onChange({ ...filter, nonEmpty: event.target.checked })
            }
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
          />
          <div className="flex flex-col">
            <label
              htmlFor={checkboxId}
              className="cursor-pointer text-sm font-medium text-foreground"
            >
              Only rows with a value
            </label>
            <span id={hintId} className="text-xs text-foreground/50">
              Hide rows where{" "}
              <span className="font-medium text-foreground/70">{columnName}</span>{" "}
              is empty.
            </span>
          </div>
        </div>
      </div>

      <DialogFooter>
        <SecondaryButton
          onClick={() => onChange({ ...filter, nonEmpty: false })}
          disabled={!filter.nonEmpty}
        >
          Clear
        </SecondaryButton>
        <PrimaryButton type="button" onClick={onDone}>
          Done
        </PrimaryButton>
      </DialogFooter>
    </>
  );
}
