/**
 * The "Group the Feature IDs" transform for the Annotations sheet (a card-level
 * filter; see `SheetTableView`). Parameterized by one or more {@link GroupSpec}s
 * naming the Compound / SMILES / Score columns, so the same logic drives the
 * MZmine variant ({@link MZMINE_GROUP}), the GNPS variant ({@link GNPS_GROUP}),
 * and both together.
 *
 * Rows collapse into one when they share the same Compound AND SMILES value for
 * EVERY active spec (compared case-SENSITIVELY — so with both specs, all four of
 * those columns must match):
 *
 *   - `Feature ID` becomes every member's id, de-duplicated and sorted (natural
 *     order, so `2` < `10`), joined with `, ` — e.g. `123, 234, 345`.
 *   - each active spec's Compound / SMILES columns show the shared value.
 *   - every other column takes its value from a single representative row: the
 *     one with the largest Score across the active specs (case-insensitive
 *     columns; non-numeric scores rank lowest), or — when none has a Score
 *     column — the row with the first (sorted) Feature ID. A column whose members
 *     disagree is flagged as a conflict so the table can render it in red.
 *
 * Pure and framework-agnostic (plain string data in, plain data out) so it's
 * unit-testable and safe to run server- or client-side.
 */

/**
 * Which columns a grouping variant reads (names matched case-insensitively).
 * `featureId`/`compound`/`smiles` are required for the variant to apply;
 * `score` only decides a group's representative row and may be absent.
 */
export interface GroupSpec {
  featureId: string;
  compound: string;
  smiles: string;
  score: string;
}

/** Group by the MZmine annotation columns. */
export const MZMINE_GROUP: GroupSpec = {
  featureId: "feature id",
  compound: "compound mzmine",
  smiles: "smiles mzmine",
  score: "score mzmine",
};

/** Group by the GNPS annotation columns. */
export const GNPS_GROUP: GroupSpec = {
  featureId: "feature id",
  compound: "compound gnps",
  smiles: "smiles gnps",
  score: "score gnps",
};

/** Merged rows plus a parallel grid marking the cells that had conflicting values. */
export interface GroupedRows {
  rows: string[][];
  /** `conflicts[r][c]` is true when the grouped row `r` merged differing values in column `c`. */
  conflicts: boolean[][];
}

/** Index of the column whose (trimmed) name case-insensitively equals `name`, or -1. */
function findColumn(header: string[], name: string): number {
  return header.findIndex((cell) => cell.trim().toLowerCase() === name);
}

/** A cell, defaulting a missing one to "". */
function at(row: string[], col: number): string {
  return row[col] ?? "";
}

/** Natural-order comparison of two Feature IDs (so `"2"` sorts before `"10"`). */
function compareIds(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true });
}

/**
 * Whether the grouping variant applies to this sheet: it needs the spec's
 * Feature ID, Compound, and SMILES columns present (names case-insensitive). The
 * Score column is optional (it only decides which row represents a group).
 */
export function canGroupFeatures(header: string[], spec: GroupSpec): boolean {
  return (
    findColumn(header, spec.featureId) !== -1 &&
    findColumn(header, spec.compound) !== -1 &&
    findColumn(header, spec.smiles) !== -1
  );
}

/**
 * Pick the row that represents a multi-row group: the one with the largest Score
 * across all the given score columns (so with both MZmine and GNPS active, the
 * bigger of the two scores wins), or — when there are none — the one with the
 * first (sorted) Feature ID. Ties fall back to the first Feature ID, so the
 * result doesn't depend on input row order.
 */
function representativeRow(
  group: string[][],
  featureCol: number,
  scoreCols: number[],
): string[] {
  const byFirstId = (a: string[], b: string[]) =>
    compareIds(at(a, featureCol), at(b, featureCol));

  if (scoreCols.length === 0) {
    return [...group].sort(byFirstId)[0]!;
  }

  // A row's score is the largest of its score columns (non-numeric cells ignored).
  const score = (row: string[]): number => {
    let best = -Infinity;
    for (const col of scoreCols) {
      const value = Number.parseFloat(at(row, col));
      if (!Number.isNaN(value) && value > best) best = value;
    }
    return best;
  };
  return [...group].sort((a, b) => score(b) - score(a) || byFirstId(a, b))[0]!;
}

/**
 * Collapse rows into grouped rows using one or more {@link GroupSpec}s. A row
 * joins a group only if it matches EVERY given spec's Compound + SMILES value
 * (case-sensitive) — so passing both the MZmine and GNPS specs requires all four
 * of those columns to agree. The representative row uses the largest Score across
 * all the specs' Score columns.
 *
 * Specs whose columns are absent from the header are ignored; if none resolve,
 * the rows are returned unchanged (all-false conflict grid), so callers can apply
 * this unconditionally.
 */
export function groupFeatures(
  header: string[],
  rows: string[][],
  specs: GroupSpec[],
): GroupedRows {
  const width = header.length;
  const noConflicts = (row: string[]) =>
    Array.from({ length: width }, (_, c) => at(row, c));
  const unchanged = (): GroupedRows => ({
    rows: rows.map(noConflicts),
    conflicts: rows.map(() => Array.from({ length: width }, () => false)),
  });

  // Keep only specs whose Feature ID + Compound + SMILES columns all exist.
  const resolved = specs.filter(
    (spec) =>
      findColumn(header, spec.featureId) !== -1 &&
      findColumn(header, spec.compound) !== -1 &&
      findColumn(header, spec.smiles) !== -1,
  );
  if (resolved.length === 0) return unchanged();

  const featureCol = findColumn(header, resolved[0]!.featureId);
  // The key columns (every resolved spec's Compound + SMILES): all must match
  // for rows to group, and all show the shared value (never a conflict).
  const keyCols: number[] = [];
  for (const spec of resolved) {
    keyCols.push(findColumn(header, spec.compound));
    keyCols.push(findColumn(header, spec.smiles));
  }
  const keyColSet = new Set(keyCols);
  const scoreCols = resolved
    .map((spec) => findColumn(header, spec.score))
    .filter((col) => col !== -1);

  // Group by all key columns' values (case-sensitive), keeping first-appearance
  // order so the table stays stable.
  const groups = new Map<string, string[][]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = keyCols.map((col) => at(row, col)).join("\u0000");
    const existing = groups.get(key);
    if (existing) {
      existing.push(row);
    } else {
      groups.set(key, [row]);
      order.push(key);
    }
  }

  const outRows: string[][] = [];
  const outConflicts: boolean[][] = [];

  for (const key of order) {
    const group = groups.get(key)!;

    // A lone row carries through unchanged (nothing to merge or conflict).
    if (group.length === 1) {
      outRows.push(noConflicts(group[0]!));
      outConflicts.push(Array.from({ length: width }, () => false));
      continue;
    }

    const ids = Array.from(new Set(group.map((row) => at(row, featureCol)))).sort(
      compareIds,
    );
    const representative = representativeRow(group, featureCol, scoreCols);

    const row: string[] = [];
    const conflicts: boolean[] = [];
    for (let c = 0; c < width; c++) {
      if (c === featureCol) {
        row[c] = ids.join(", ");
        conflicts[c] = false;
      } else if (keyColSet.has(c)) {
        // Equal across the group by construction — show the shared value.
        row[c] = at(representative, c);
        conflicts[c] = false;
      } else {
        row[c] = at(representative, c);
        conflicts[c] = new Set(group.map((member) => at(member, c))).size > 1;
      }
    }
    outRows.push(row);
    outConflicts.push(conflicts);
  }

  return { rows: outRows, conflicts: outConflicts };
}
