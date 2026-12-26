"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

import Dialog from "@/components/ui/dialog";
import { DialogFooter, PrimaryButton, SecondaryButton } from "@/components/ui/dialog-parts";
import FunnelIcon from "@/components/ui/icons/funnel";

/**
 * The filters a single column can have, applied together (a row must satisfy
 * every one that's set): keep only non-empty cells, and/or keep only cells that
 * contain a given substring (case-insensitive). Shaped as an object so more can
 * be added without touching the row-matching or dialog wiring.
 */
interface ColumnFilter {
  /** Keep only rows whose cell in this column has a value (non-empty). */
  nonEmpty: boolean;
  /** Keep only rows whose cell contains this text (case-insensitive, trimmed); `""` is off. */
  contains: string;
}

/** A column with nothing filtered. */
const NO_FILTER: ColumnFilter = { nonEmpty: false, contains: "" };

/** Whether a filter actually constrains anything (so inactive columns can be dropped). */
function isActive(filter: ColumnFilter): boolean {
  return filter.nonEmpty || filter.contains.trim() !== "";
}

/**
 * A column's label for its filter control: the header name, or a positional
 * fallback when it's blank. When the same name repeats in the header, the
 * position is appended so each control's accessible name stays unique.
 */
function columnLabel(header: string[], index: number): string {
  const name = header[index]?.trim();
  if (!name) return `Column ${index + 1}`;
  const isDuplicate = header.filter((cell) => cell.trim() === name).length > 1;
  return isDuplicate ? `${name} (column ${index + 1})` : name;
}

/** Whether a cell counts as having a value (non-empty after trimming). */
function hasValue(cell: string | undefined): boolean {
  return (cell ?? "").trim() !== "";
}

/** Whether a cell passes a column's combined filter. */
function matchesFilter(cell: string | undefined, filter: ColumnFilter): boolean {
  const value = cell ?? "";
  if (filter.nonEmpty && !hasValue(value)) return false;
  const needle = filter.contains.trim().toLowerCase();
  if (needle !== "" && !value.toLowerCase().includes(needle)) return false;
  return true;
}

interface SheetTableProps {
  /** Column headers, in sheet order. */
  header: string[];
  /** Data rows, each already normalized to `header.length` cells. */
  rows: string[][];
  /**
   * Optional grid parallel to `rows`: `conflicts[r][c]` true renders that cell in
   * the danger color. Used by the "Group the Feature IDs" card filters to flag a
   * merged cell whose source rows disagreed. Omitted when nothing is grouped.
   */
  conflicts?: boolean[][];
  /**
   * The sheet's original row count, before any card-level transform (grouping)
   * reduced `rows`. The footer reads "X of Y rows" against this, so grouping
   * counts as a filter. Defaults to `rows.length` when the rows aren't derived.
   */
  totalRows?: number;
  /** Note shown when the sheet has columns but no data rows at all. */
  noRowsText: string;
  /**
   * Optional content rendered below the table, given the rows currently passing
   * the filters — so it can summarize exactly what's shown (e.g. the Annotations
   * class charts). Receives each surviving row's cells, in display order.
   */
  belowTable?: (filteredRows: string[][]) => ReactNode;
}

/**
 * The interactive worksheet table used by the detail-page sheet cards
 * (Annotations, Abundances) via {@link SheetTableCard}. The data is read
 * server-side; this client island adds per-column filtering: each header carries
 * a filter button that opens a small dialog, and active filters combine (a row
 * shows only if it passes every column's filter). Each column offers two: keep
 * only non-empty cells, and a case-insensitive "contains text" match.
 */
export default function SheetTable({
  header,
  rows,
  conflicts,
  totalRows,
  noRowsText,
  belowTable,
}: SheetTableProps) {
  // Per-column filters, keyed by column index (see setColumnFilter for when an
  // entry is kept; isActive decides whether it actually filters).
  const [filters, setFilters] = useState<Record<number, ColumnFilter>>({});
  // The column whose filter dialog is open, or null when none is.
  const [openColumn, setOpenColumn] = useState<number | null>(null);

  // Count against the original total (see `totalRows`), so grouping reads as a filter.
  const total = totalRows ?? rows.length;

  // A column's button lights up only when its stored filter actually constrains
  // rows — a whitespace-only "contains" is kept for the text field but is inert.
  const columnActive = (index: number) => {
    const filter = filters[index];
    return filter !== undefined && isActive(filter);
  };

  const filtered = useMemo(() => {
    const active = Object.entries(filters)
      .map(([col, f]) => [Number(col), f] as const)
      .filter(([, f]) => isActive(f));
    // AND across columns: a row survives only if it passes every active filter.
    // Carry each surviving row's conflict flags alongside its cells so they stay
    // aligned after filtering.
    const out: { cells: string[]; conflicts: boolean[] }[] = [];
    rows.forEach((row, i) => {
      if (active.every(([col, f]) => matchesFilter(row[col], f))) {
        out.push({ cells: row, conflicts: conflicts?.[i] ?? [] });
      }
    });
    return out;
  }, [rows, conflicts, filters]);

  // The cells of the surviving rows, for `belowTable` (memoized so a summary
  // isn't handed a fresh array identity on every unrelated re-render).
  const filteredCells = useMemo(
    () => filtered.map((row) => row.cells),
    [filtered],
  );

  const setColumnFilter = (col: number, next: ColumnFilter) => {
    setFilters((prev) => {
      const copy = { ...prev };
      // Retain whatever the user entered (so the text field shows it verbatim),
      // dropping the column only when it's back to the default. Whether a stored
      // filter actually constrains rows is decided by `isActive` at the use sites.
      if (next.nonEmpty || next.contains !== "") {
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
                        active={columnActive(i)}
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
                  {row.cells.map((cell, c) => {
                    const conflict = row.conflicts[c] === true;
                    return (
                      <td
                        key={c}
                        className={`whitespace-nowrap px-3 py-2 ${
                          conflict ? "text-danger-text" : "text-foreground/70"
                        }`}
                        title={
                          conflict
                            ? "Grouped rows had different values here"
                            : undefined
                        }
                      >
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {total === 0 ? (
        <p className="mt-3 text-sm text-foreground/50">{noRowsText}</p>
      ) : filtered.length === 0 ? (
        <p className="mt-3 text-sm text-foreground/50">No rows match the filters.</p>
      ) : (
        <p className="mt-3 text-xs text-foreground/40">
          {filtered.length < total
            ? `${filtered.length} of ${total} rows`
            : `${filtered.length} ${filtered.length === 1 ? "row" : "rows"}`}
        </p>
      )}

      {belowTable ? belowTable(filteredCells) : null}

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
            filter={filters[openColumn] ?? NO_FILTER}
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
      <FunnelIcon filled={active} className="h-3.5 w-3.5" />
    </button>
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
  const checkboxHintId = useId();
  const containsId = useId();
  const containsHintId = useId();
  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        <div className="flex items-start gap-3">
          <input
            id={checkboxId}
            type="checkbox"
            checked={filter.nonEmpty}
            aria-describedby={checkboxHintId}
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
            <span id={checkboxHintId} className="text-xs text-foreground/50">
              Hide rows where{" "}
              <span className="font-medium text-foreground/70">{columnName}</span>{" "}
              is empty.
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={containsId}
            className="text-sm font-medium text-foreground"
          >
            Contains text
          </label>
          <input
            id={containsId}
            type="text"
            value={filter.contains}
            aria-describedby={containsHintId}
            onChange={(event) =>
              onChange({ ...filter, contains: event.target.value })
            }
            placeholder="Type to filter…"
            className="h-10 w-full rounded-lg border border-foreground/15 bg-background px-3 text-sm text-foreground outline-none transition-colors placeholder:text-foreground/40 hover:border-foreground/25 focus-visible:border-foreground/25 focus-visible:ring-2 focus-visible:ring-primary"
          />
          <span id={containsHintId} className="text-xs text-foreground/50">
            Case-insensitive; keeps rows where{" "}
            <span className="font-medium text-foreground/70">{columnName}</span>{" "}
            contains this text.
          </span>
        </div>
      </div>

      <DialogFooter>
        {/* Enabled whenever anything is entered — including whitespace-only text
            that doesn't actually filter — so the field can always be wiped. */}
        <SecondaryButton
          onClick={() => onChange(NO_FILTER)}
          disabled={!filter.nonEmpty && filter.contains === ""}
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
