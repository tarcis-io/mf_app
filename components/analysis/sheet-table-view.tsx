"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

import AnnotationClassCharts from "@/components/analysis/annotation-class-charts";
import Card from "@/components/ui/card";
import Dialog from "@/components/ui/dialog";
import { DialogFooter, PrimaryButton, SecondaryButton } from "@/components/ui/dialog-parts";
import FunnelIcon from "@/components/ui/icons/funnel";
import SheetTable from "@/components/analysis/sheet-table";
import {
  canGroupFeatures,
  groupFeatures,
  GNPS_GROUP,
  MZMINE_GROUP,
  type GroupSpec,
} from "@/lib/analysis/group-features";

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
 * independent toggles: selecting several combines them (see `@/lib/analysis/group-features`).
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
  /**
   * Optional controls rendered at the top of the card body, above the table —
   * e.g. the Abundances card's per-field tab strip. Omitted by the Annotations
   * card, which has no toolbar.
   */
  toolbar?: ReactNode;
}

/**
 * The card around an interactive worksheet table. It owns the CARD-LEVEL filters
 * (shown as a button on the right of the Card header, opposite the icon + title)
 * and feeds the resulting rows to {@link SheetTable}, which owns the per-column
 * filters in the body.
 *
 * The card filters are the "Group the Feature IDs" groupings ({@link GROUPINGS}),
 * each offered only when its columns are present (so in practice only on
 * Annotations; see `@/lib/analysis/group-features`). The filter button is always shown for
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
  toolbar,
}: SheetTableViewProps) {
  // The groupings whose columns this sheet actually has.
  const available = useMemo(
    () => GROUPINGS.filter((g) => canGroupFeatures(header, g.spec)),
    [header],
  );
  // Which groupings are active (by id). Independent toggles: selecting both the
  // MZmine and GNPS groupings combines them (a row must match all four key
  // columns; the representative uses the bigger of the two scores).
  const [activeIds, setActiveIds] = useState<string[]>([]);
  const [filterOpen, setFilterOpen] = useState(false);

  // Clear the filters when a fresh dataset arrives. The page re-fetches uncached
  // on every visit, so navigating away and back hands down a new `rows` array;
  // reset the card filters here and bump `dataVersion` to re-key (and so reset)
  // the per-column filters that live inside SheetTable. In-page interaction —
  // including toggling a grouping, which changes `display.rows` but not `rows` —
  // keeps the same `rows` reference, so active filters are left untouched.
  // (React's "adjust state during render" pattern.)
  const [renderedRows, setRenderedRows] = useState(rows);
  const [dataVersion, setDataVersion] = useState(0);
  if (rows !== renderedRows) {
    setRenderedRows(rows);
    setActiveIds([]);
    setFilterOpen(false);
    setDataVersion((v) => v + 1);
  }

  const hasCardFilters = available.length > 0;
  // The specs for the groupings currently on (resolved against `available`, so a
  // stale id never counts). Combining two means a row must match all of them.
  const activeSpecs = useMemo(
    () => available.filter((g) => activeIds.includes(g.id)).map((g) => g.spec),
    [available, activeIds],
  );
  const groupActive = activeSpecs.length > 0;

  const display = useMemo(() => {
    if (activeSpecs.length === 0) {
      return { rows, conflicts: undefined as boolean[][] | undefined };
    }
    return groupFeatures(header, rows, activeSpecs);
  }, [activeSpecs, header, rows]);

  const toggleGrouping = (id: string, on: boolean) =>
    setActiveIds((prev) =>
      on ? [...prev.filter((x) => x !== id), id] : prev.filter((x) => x !== id),
    );

  return (
    <Card
      id={id}
      title={title}
      icon={icon}
      actions={
        <CardFilterButton
          active={groupActive}
          disabled={!hasCardFilters}
          onClick={() => setFilterOpen(true)}
        />
      }
    >
      {toolbar}
      <SheetTable
        key={dataVersion}
        header={header}
        rows={display.rows}
        conflicts={display.conflicts}
        totalRows={rows.length}
        noRowsText={noRowsText}
        belowTable={(filteredRows) => (
          <AnnotationClassCharts header={header} rows={filteredRows} />
        )}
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
              activeIds={activeIds}
              onToggle={toggleGrouping}
              onClear={() => setActiveIds([])}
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
      <FunnelIcon filled={active} className="h-4 w-4" />
    </button>
  );
}

/**
 * The card-level filter dialog body: one checkbox per available grouping. The
 * toggles are independent — selecting both the MZmine and GNPS groupings
 * combines them (a row must then match all four key columns).
 */
function CardFilterBody({
  groupings,
  activeIds,
  onToggle,
  onClear,
  onDone,
}: {
  groupings: Grouping[];
  activeIds: string[];
  onToggle: (id: string, checked: boolean) => void;
  onClear: () => void;
  onDone: () => void;
}) {
  // Each toggle's description covers its own columns; when more than one is on,
  // the groupings combine (a row must match them all), which this note explains.
  const combined =
    groupings.filter((g) => activeIds.includes(g.id)).length > 1;

  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        {groupings.map((grouping) => (
          <GroupingToggle
            key={grouping.id}
            label={grouping.label}
            source={grouping.source}
            checked={activeIds.includes(grouping.id)}
            onChange={(on) => onToggle(grouping.id, on)}
          />
        ))}

        {combined ? (
          <p className="text-xs text-foreground/50">
            With more than one selected, a row is grouped only if it matches all
            the selected groupings.
          </p>
        ) : null}
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onClear} disabled={activeIds.length === 0}>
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
          Merge rows that share the same Compound {source} and SMILES {source}{" "}
          into one, combining their Feature IDs. Columns whose merged rows
          disagree are shown in red.
        </span>
      </div>
    </div>
  );
}
