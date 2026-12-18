"use client";

import { useId, useMemo, useState, type ReactNode } from "react";

import Card from "@/components/card";
import Dialog from "@/components/dialog";
import { DialogFooter, PrimaryButton, SecondaryButton } from "@/components/dialog-parts";
import SheetTable from "@/components/sheet-table";
import { canGroupFeatures, groupFeatures } from "@/lib/group-features";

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
 * Today the one card-level filter is "Group the Feature IDs", offered only when
 * the sheet has the columns it needs (so in practice only on Annotations; see
 * `@/lib/group-features`). The button and dialog appear whenever at least one
 * card filter applies, so another sheet (e.g. Abundances) can gain its own later
 * by adding to that set.
 */
export default function SheetTableView({
  id,
  title,
  icon,
  header,
  rows,
  noRowsText,
}: SheetTableViewProps) {
  const canGroup = canGroupFeatures(header);
  const [grouped, setGrouped] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  // Only grouping exists today; `hasCardFilters` is what gates the header button,
  // so adding another available filter here lights it up without further wiring.
  const hasCardFilters = canGroup;
  const groupActive = grouped && canGroup;

  const display = useMemo(() => {
    if (groupActive) return groupFeatures(header, rows);
    return { rows, conflicts: undefined as boolean[][] | undefined };
  }, [groupActive, header, rows]);

  return (
    <Card
      id={id}
      title={title}
      icon={icon}
      actions={
        hasCardFilters ? (
          <CardFilterButton
            active={groupActive}
            onClick={() => setFilterOpen(true)}
          />
        ) : undefined
      }
    >
      <SheetTable
        header={header}
        rows={display.rows}
        conflicts={display.conflicts}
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
              canGroup={canGroup}
              grouped={grouped}
              onToggleGroup={setGrouped}
              onClear={() => setGrouped(false)}
              onDone={() => setFilterOpen(false)}
            />
          ) : null}
        </Dialog>
      ) : null}
    </Card>
  );
}

/** The card-header filter trigger (right of the title). Filled funnel when a card filter is active. */
function CardFilterButton({
  active,
  onClick,
}: {
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Filters"
      aria-haspopup="dialog"
      aria-pressed={active}
      title="Filters"
      className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none ${
        active
          ? "bg-primary/[.12] text-primary"
          : "text-foreground/50 hover:bg-foreground/[.06] hover:text-foreground"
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

/** The card-level filter dialog body. One toggle today: "Group the Feature IDs". */
function CardFilterBody({
  canGroup,
  grouped,
  onToggleGroup,
  onClear,
  onDone,
}: {
  canGroup: boolean;
  grouped: boolean;
  onToggleGroup: (next: boolean) => void;
  onClear: () => void;
  onDone: () => void;
}) {
  const checkboxId = useId();
  const hintId = useId();
  return (
    <>
      <div className="flex flex-col gap-5 px-6 py-5">
        <div className="flex items-start gap-3">
          <input
            id={checkboxId}
            type="checkbox"
            checked={grouped && canGroup}
            disabled={!canGroup}
            aria-describedby={hintId}
            onChange={(event) => onToggleGroup(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed"
          />
          <div className="flex flex-col">
            <label
              htmlFor={checkboxId}
              className="cursor-pointer text-sm font-medium text-foreground"
            >
              Group the Feature IDs
            </label>
            <span id={hintId} className="text-xs text-foreground/50">
              Merge rows that share the same Compound MZmine and SMILES MZmine
              into one, combining their Feature IDs. Columns whose merged rows
              disagree are shown in red.
            </span>
          </div>
        </div>
      </div>

      <DialogFooter>
        <SecondaryButton onClick={onClear} disabled={!(grouped && canGroup)}>
          Clear
        </SecondaryButton>
        <PrimaryButton type="button" onClick={onDone}>
          Done
        </PrimaryButton>
      </DialogFooter>
    </>
  );
}
