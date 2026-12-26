"use client";

import { useRef, useState } from "react";

import SheetTableCard from "@/components/analysis/sheet-table-card";
import { type ParsedSheet } from "@/lib/analysis/parse-xlsx";

/** One abundances tab: the metadata column the sheet groups by, and its parsed sheet. */
export interface AbundanceTab {
  /** The grouping column's name — the tab's label (the `<field>` in `abundances - <field>`). */
  field: string;
  /** The parsed `abundances - <field>` worksheet. */
  sheet: ParsedSheet;
}

/**
 * Result the detail page passes in: the batch's abundances as one tab per
 * grouping field — the results workbook now carries one `abundances - <field>`
 * sheet per field instead of a single "Abundances" sheet — or an `error` flag
 * when the workbook couldn't be loaded/read.
 */
export type AbundancesResult = { tabs: AbundanceTab[] } | { error: true };

const CARD_ID = "batch-abundances";
const CARD_TITLE = "Abundances";
const ERROR_TEXT = "Couldn't load abundances right now.";
const EMPTY_TEXT = "No abundances.";
const NO_ROWS_TEXT = "No abundance rows.";

/**
 * The batch's abundances, shown as a single card with one tab per grouping
 * field. Each tab renders that field's `abundances - <field>` sheet through the
 * shared {@link SheetTableCard}, so the table, per-column filters, row count and
 * charts are exactly as before — there can just be several now, switchable by
 * field. Shown by the detail page only for a `processed` batch, after the
 * Annotations card.
 */
export default function AbundancesCard({
  result,
}: {
  result: AbundancesResult;
}) {
  // A whole-workbook load/parse failure: no tabs to offer, just the error state.
  if ("error" in result) {
    return <AbundancesSheetCard result={{ error: true }} />;
  }
  return <AbundancesTabsCard tabs={result.tabs} />;
}

/** The tabbed body (owns the active-tab state). */
function AbundancesTabsCard({ tabs }: { tabs: AbundanceTab[] }) {
  const [activeField, setActiveField] = useState(tabs[0]?.field ?? "");
  // Fall back to the first tab if the remembered field is somehow absent.
  const activeTab = tabs.find((t) => t.field === activeField) ?? tabs[0];

  // No fields at all → the empty state, no tab strip. (The page omits the card
  // entirely in this case, so this is a defensive fallback.)
  if (!activeTab) {
    return <AbundancesSheetCard result={{ header: [], rows: [] }} />;
  }

  return (
    <AbundancesSheetCard
      result={activeTab.sheet}
      toolbar={
        <AbundanceTabs
          fields={tabs.map((t) => t.field)}
          active={activeTab.field}
          onSelect={setActiveField}
        />
      }
    />
  );
}

/** Thin wrapper over SheetTableCard that fills in the card's fixed id/title/icon/copy. */
function AbundancesSheetCard({
  result,
  toolbar,
}: {
  result: ParsedSheet | { error: true };
  toolbar?: React.ReactNode;
}) {
  return (
    <SheetTableCard
      id={CARD_ID}
      title={CARD_TITLE}
      icon={<AbundancesIcon />}
      result={result}
      errorText={ERROR_TEXT}
      emptyText={EMPTY_TEXT}
      noRowsText={NO_ROWS_TEXT}
      toolbar={toolbar}
    />
  );
}

/**
 * The per-field tab strip (a WAI-ARIA tablist). Roving tabindex plus
 * Arrow/Home/End keys move between tabs; selecting one swaps the sheet shown
 * below. One tab per `abundances - <field>` sheet, labelled by its `<field>`.
 */
function AbundanceTabs({
  fields,
  active,
  onSelect,
}: {
  fields: string[];
  active: string;
  onSelect: (field: string) => void;
}) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const last = fields.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = index === last ? 0 : index + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = index === 0 ? last : index - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    onSelect(fields[next]!);
    tabRefs.current[next]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="Abundance groupings"
      className="mb-4 flex gap-1 overflow-x-auto border-b border-foreground/[.08]"
    >
      {fields.map((field, index) => {
        const selected = field === active;
        return (
          <button
            key={field}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            // Roving tabindex: only the active tab is in the tab order; the
            // arrow keys reach the rest.
            tabIndex={selected ? 0 : -1}
            onClick={() => onSelect(field)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`-mb-px shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none ${
              selected
                ? "border-primary text-foreground"
                : "border-transparent text-foreground/60 hover:border-foreground/20 hover:text-foreground"
            }`}
          >
            {field}
          </button>
        );
      })}
    </div>
  );
}

/** A bar-chart glyph for the Abundances card title (abundances ≈ quantities per feature). */
function AbundancesIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      {/* Baseline + three bars of increasing height. */}
      <path d="M3 21h18" />
      <rect x="5" y="13" width="3.5" height="5" rx="0.5" />
      <rect x="10.25" y="9" width="3.5" height="9" rx="0.5" />
      <rect x="15.5" y="5" width="3.5" height="13" rx="0.5" />
    </svg>
  );
}
