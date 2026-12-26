/**
 * Count how often each value appears in a single column of a table, for the
 * annotation class pie charts (see `@/components/analysis/annotation-class-charts`).
 *
 * Pure and framework-agnostic (plain row data in, plain counts out) so it's
 * unit-testable and reused by the charts regardless of where the rows come from
 * (the charts are fed the table's *filtered* rows).
 */

/** One slice of a distribution: a value and how many rows had it. */
export interface DistributionSlice {
  label: string;
  count: number;
}

/**
 * Tally the values in column `col` across `rows`, largest first. Blank cells
 * (empty or whitespace-only) are ignored — they aren't a class. Ties break by
 * label (A→Z) so the order is stable.
 *
 * At most `topN` named values are returned; everything past the top `topN` is
 * rolled into a trailing `"Others"` slice. So with the default `topN` of 9 the
 * result is at most 10 slices (9 named + "Others"). Fewer than `topN` distinct
 * values are all returned as-is, with no "Others".
 */
export function columnDistribution(
  rows: string[][],
  col: number,
  topN = 9,
): DistributionSlice[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const value = (row[col] ?? "").trim();
    if (value === "") continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  const sorted = [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  if (sorted.length <= topN) return sorted;

  const named = sorted.slice(0, topN);
  const othersCount = sorted
    .slice(topN)
    .reduce((sum, slice) => sum + slice.count, 0);
  return [...named, { label: "Others", count: othersCount }];
}
