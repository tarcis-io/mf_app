"use client";

import { ResponsivePie } from "@nivo/pie";
import { useMemo } from "react";

import TitledFieldset from "@/components/ui/titled-fieldset";
import {
  columnDistribution,
  type DistributionSlice,
} from "@/lib/analysis/column-distribution";

/**
 * Class-distribution pie charts for the Annotations sheet: one inner card per
 * NPClassifier column that's present, each titled by the column and showing how
 * often each class occurs. Fed the table's **filtered** rows (see `SheetTable`'s
 * `belowTable`), so the charts always reflect what's on screen.
 *
 * The columns are hardcoded (these only ever appear on an annotations sheet), so
 * this renders nothing for any other sheet. Three charts share a row on large
 * screens; one per row below that.
 *
 * `@nivo/pie` draws the pie directly. The legend is plain HTML on purpose: the
 * NPClassifier class names are long, so this lets each truncate (full name on
 * hover) and carries the counts as text — which also makes it the accessible
 * view of the otherwise decorative SVG chart.
 */

/** The NPClassifier columns to chart, in display order. */
const CHART_COLUMNS = [
  "NPClassifier Pathway",
  "NPClassifier Superclass",
  "NPClassifier Class",
] as const;

/** Categorical palette for the (up to 9) named slices. */
const SLICE_COLORS = [
  "#f97316", // orange (brand)
  "#3b82f6", // blue
  "#22c55e", // green
  "#a855f7", // purple
  "#f59e0b", // amber
  "#ec4899", // pink
  "#14b8a6", // teal
  "#ef4444", // red
  "#06b6d4", // cyan
];
/** Neutral tone for the aggregated "Others" slice. */
const OTHERS_COLOR = "#94a3b8"; // slate

function sliceColor(index: number, label: string): string {
  if (label === "Others") return OTHERS_COLOR;
  return SLICE_COLORS[index % SLICE_COLORS.length]!;
}

/** Shape a distribution for `@nivo/pie`, carrying each slice's own color. */
function toPieData(slices: DistributionSlice[]) {
  return slices.map((slice, index) => ({
    id: slice.label,
    value: slice.count,
    color: sliceColor(index, slice.label),
  }));
}

/** Theme the (HTML) tooltip so it's readable in both light and dark. */
const PIE_THEME = {
  tooltip: {
    container: {
      background: "var(--background)",
      color: "var(--foreground)",
      fontSize: 12,
    },
  },
};

/** Index of each present chart column (matched case-insensitively, trimmed). */
function presentColumns(header: string[]): { title: string; index: number }[] {
  return CHART_COLUMNS.map((name) => ({
    title: name,
    index: header.findIndex(
      (cell) => cell.trim().toLowerCase() === name.toLowerCase(),
    ),
  })).filter((column) => column.index !== -1);
}

export default function AnnotationClassCharts({
  header,
  rows,
}: {
  header: string[];
  /** The filtered rows currently shown by the table. */
  rows: string[][];
}) {
  const columns = useMemo(() => presentColumns(header), [header]);
  const charts = useMemo(
    () =>
      columns.map((column) => ({
        title: column.title,
        slices: columnDistribution(rows, column.index),
      })),
    [columns, rows],
  );

  // No NPClassifier columns (e.g. the Abundances sheet), or nothing to summarize
  // under the current filters → render nothing.
  if (columns.length === 0 || rows.length === 0) return null;

  return (
    <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
      {charts.map((chart) => (
        // `min-w-0` lets the grid item shrink to its track so the legend labels
        // truncate instead of overflowing into the neighbouring chart.
        <TitledFieldset
          key={chart.title}
          title={chart.title}
          className="min-w-0"
        >
          {chart.slices.length === 0 ? (
            <p className="text-xs text-foreground/50">No values.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {/* Centred, width-capped so the pie looks right whether the card
                  is a narrow third (large screens) or full width (stacked). */}
              <div className="mx-auto h-44 w-full max-w-[11rem]">
                <ResponsivePie
                  data={toPieData(chart.slices)}
                  colors={{ datum: "data.color" }}
                  margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
                  innerRadius={0}
                  padAngle={0.5}
                  borderWidth={1}
                  borderColor={{ from: "color", modifiers: [["darker", 0.3]] }}
                  enableArcLabels={false}
                  enableArcLinkLabels={false}
                  activeOuterRadiusOffset={6}
                  theme={PIE_THEME}
                />
              </div>
              <ul className="flex flex-col gap-1">
                {chart.slices.map((slice, index) => (
                  <li
                    key={slice.label}
                    className="flex items-center gap-2 text-xs"
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: sliceColor(index, slice.label) }}
                    />
                    <span
                      className="min-w-0 flex-1 truncate text-foreground/70"
                      title={slice.label}
                    >
                      {slice.label}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums text-foreground/80">
                      {slice.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </TitledFieldset>
      ))}
    </div>
  );
}
