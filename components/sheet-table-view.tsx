"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

import Card from "@/components/card";
import Dialog from "@/components/dialog";
import { DialogFooter, PrimaryButton, SecondaryButton } from "@/components/dialog-parts";
import SheetTable from "@/components/sheet-table";
import {
  canGroupFeatures,
  groupFeatures,
  GNPS_GROUP,
  MZMINE_GROUP,
  type GroupSpec,
} from "@/lib/group-features";

/** One selectable grouping: its id, checkbox label, the word used in its description, and column spec. */
interface Grouping {
  id: string;
  label: string;
  /** The annotation source named in the description (e.g. "MZmine", "GNPS"). */
  source: string;
  spec: GroupSpec;
}

/**
 * The card-level groupings, in display order. Each applies only when its columns
 * are present, so adding a variant here is all it takes to offer it. They are
 * mutually exclusive (a sheet is grouped by at most one at a time).
 */
const GROUPINGS: Grouping[] = [
  {
    id: "mzmine",
    label: "Group the Feature IDs - MZmine",
    source: "MZmine",
    spec: MZMINE_GROUP,
  },
  {
    id: "gnps",
    label: "Group the Feature IDs - GNPS",
    source: "GNPS",
    spec: GNPS_GROUP,
  },
];

interface SheetTableViewProps {
  /** Card heading id (the `<section>` is labelled by it). */
  id: string;
  /** Card heading text. */
  title: ReactNode;
  /** Decorative card heading icon. */
  icon: ReactNode;
  /** Column headers, in sheet order. */
  header: string[];
  /** Data rows, normalized to `header.length` cells. */
  rows: string[][];
  /** Note shown when the sheet has columns but no data rows. */
  noRowsText: string;
}

/**
 * The card around an interactive worksheet table. It owns the CARD-LEVEL filters
 * (shown as a button on the right of the Card header, opposite the icon + title)
 * and feeds the resulting rows to {@link SheetTable}, which owns the per-column
 * filters in the body.
 *
 * The card filters are the "Group the Feature IDs" groupings ({@link GROUPINGS}),
 * each offered only when its columns are present (so in practice only on
 * Annotations; see `@/lib/group-features`). The filter button is always shown for
 * a consistent header, but is disabled when none applies (e.g. Abundances, or
 * Annotations without the grouping columns).
 */
export default function SheetTableView({
  id,
  title,
  icon,
  header,
  rows,
  noRowsText,
}: SheetTableViewProps) {
  // The groupings whose columns this sheet actually has.
  const available = useMemo(
    () => GROUPINGS.filter((g) => canGroupFeatures(header, g.spec)),
    [header],
  );
  // Which grouping is active (by id), or null. At most one at a time.
  const [groupingId, setGroupingId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  // Clear the card filters when a fresh dataset arrives. The page re-fetches
  // uncached on every visit, so navigating away and back hands down a new `rows`
  // array — reset then, matching how the per-column filters start clean on
  // revisit. In-page interaction keeps the same `rows` reference, so an active
  // grouping is left untouched. (React's "adjust state during render" pattern.)
  const [renderedRows, setRenderedRows] = useState(rows);
  if (rows !== renderedRows) {
    setRenderedRows(rows);
    setGroupingId(null);
    setFilterOpen(false);
  }

  const hasCardFilters = available.length > 0;
  // Resolve against the available set, so a stale id can never apply.
  const activeGrouping = available.find((g) => g.id === groupingId) ?? null;

  const display = useMemo(() => {
    if (activeGrouping) return groupFeatures(header, rows, activeGrouping.spec);
    return { rows, conflicts: undefined as boolean[][] | undefined };
  }, [activeGrouping, header, rows]);

  return (
    <Card
      id={id}
      title={title}
      icon={icon}
      actions={
        <CardFilterButton
          active={activeGrouping !== null}
          disabled={!hasCardFilters}
          onClick={() => setFilterOpen(true)}
        />
      }
    >
      <SheetTable
        header={header}
        rows={display.rows}
        conflicts={display.conflicts}
        totalRows={rows.length}
        noRowsText={noRowsText}
      />

      {hasCardFilters ? (
        <Dialog
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          title="Filters"
        >
          {filterOpen ? (
            <CardFilterBody
              groupings={available}
              activeId={groupingId}
              onChange={setGroupingId}
              onClear={() => setGroupingId(null)}
              onDone={() => setFilterOpen(false)}
            />
          ) : null}
        </Dialog>
      ) : null}
    </Card>
  );
}

/**
 * The card-header filter trigger (right of the title). Always rendered so the
 * header is consistent across cards, but `disabled` when the card has no
 * applicable filter (e.g. Abundances, or Annotations without the grouping
 * columns). Filled funnel when a card filter is active.
 */
function CardFilterButton({
  active,
  disabled,
  onClick,
}: {
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label="Filters"
      aria-haspopup="dialog"
      aria-pressed={active}
      title={disabled ? "No filters available for this table" : "Filters"}
      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none ${
        disabled
          ? "text-foreground/50"
          : active
            ? "cursor-pointer bg-primary/[.12] text-primary"
            : "cursor-pointer text-foreground/50 hover:bg-foreground/[.06] hover:text-foreground"
      }`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill={active ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
      >
        <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
      </svg>
    </button>
  );
}

/**
 * The card-level filter dialog body: one checkbox per available grouping. The
 * groupings are mutually exclusive — checking one switches to it (and unchecks
 * any other), so a sheet is grouped by at most one at a time.
 */
function CardFilterBody({
  groupings,
  activeId,
  onChange,
  onClear,
  onDone,
}: {
  groupings: Grouping[];
  activeId: string | null;
  onChange: (id: string | null) => void;
  onClear: () => void;
  onDone: () => void;
}) {
  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        {groupings.map((grouping) => (
          <GroupingToggle
            key={grouping.id}
            label={grouping.label}
            source={grouping.source}
            checked={activeId === grouping.id}
            onChange={(on) => onChange(on ? grouping.id : null)}
          />
        ))}
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onClear} disabled={activeId === null}>
          Clear
        </SecondaryButton>
        <PrimaryButton type="button" onClick={onDone}>
          Done
        </PrimaryButton>
      </DialogFooter>
    </>
  );
}

/** One grouping checkbox with its source-specific description. */
function GroupingToggle({
  label,
  source,
  checked,
  onChange,
}: {
  label: string;
  source: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const checkboxId = useId();
  const hintId = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={checkboxId}
        type="checkbox"
        checked={checked}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary"
      />
      <div className="flex flex-col">
        <label
          htmlFor={checkboxId}
          className="cursor-pointer text-sm font-medium text-foreground"
        >
          {label}
        </label>
        <span id={hintId} className="text-xs text-foreground/50">
          Merge rows that share the same Compound {source} and SMILES {source}
          into one, combining their Feature IDs. Columns whose merged rows
          disagree are shown in red.
        </span>
      </div>
    </div>
  );
}
