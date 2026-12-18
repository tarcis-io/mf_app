/**
 * The "Group the Feature IDs" transform for the Annotations sheet (a card-level
 * filter; see `SheetTableView`). Parameterized by a {@link GroupSpec} naming the
 * Compound / SMILES / Score columns, so the same logic drives both the MZmine
 * variant ({@link MZMINE_GROUP}) and the GNPS variant ({@link GNPS_GROUP}).
 *
 * Rows that share the same Compound AND SMILES value (per the spec; compared
 * case-SENSITIVELY) collapse into one:
 *
 *   - `Feature ID` becomes every member's id, de-duplicated and sorted (natural
 *     order, so `2` < `10`), joined with `, ` — e.g. `123, 234, 345`.
 *   - the spec's Compound / SMILES columns show the shared value.
 *   - every other column takes its value from a single representative row: the
 *     one with the largest Score (per the spec; case-insensitive column;
 *     non-numeric scores rank lowest), or — when there is no Score column — the
 *     row with the first (sorted) Feature ID. A column whose members disagree is
 *     flagged as a conflict so the table can render it in red.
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
 * Pick the row that represents a multi-row group: the one with the largest
 * Score, or — absent that column — the one with the first (sorted) Feature ID.
 * Ties on score fall back to the first Feature ID, so the result doesn't depend
 * on input row order.
 */
function representativeRow(
  group: string[][],
  featureCol: number,
  scoreCol: number,
): string[] {
  const byFirstId = (a: string[], b: string[]) =>
    compareIds(at(a, featureCol), at(b, featureCol));

  if (scoreCol === -1) {
    return [...group].sort(byFirstId)[0]!;
  }

  const score = (row: string[]): number => {
    const value = Number.parseFloat(at(row, scoreCol));
    return Number.isNaN(value) ? -Infinity : value;
  };
  return [...group].sort((a, b) => score(b) - score(a) || byFirstId(a, b))[0]!;
}

/**
 * Collapse rows sharing the spec's Compound + SMILES values into grouped rows.
 * Returns the rows unchanged (with an all-false conflict grid) when the required
 * columns are absent, so callers can apply it unconditionally.
 */
export function groupFeatures(
  header: string[],
  rows: string[][],
  spec: GroupSpec,
): GroupedRows {
  const featureCol = findColumn(header, spec.featureId);
  const compoundCol = findColumn(header, spec.compound);
  const smilesCol = findColumn(header, spec.smiles);
  const scoreCol = findColumn(header, spec.score);
  const width = header.length;

  const noConflicts = (row: string[]) =>
    Array.from({ length: width }, (_, c) => at(row, c));

  if (featureCol === -1 || compoundCol === -1 || smilesCol === -1) {
    return {
      rows: rows.map(noConflicts),
      conflicts: rows.map(() => Array.from({ length: width }, () => false)),
    };
  }

  // Group by (Compound, SMILES), case-sensitive, keeping the order each group
  // first appears so the table stays stable.
  const groups = new Map<string, string[][]>();
  const order: string[] = [];
  for (const row of rows) {
    const key = `${at(row, compoundCol)}\u0000${at(row, smilesCol)}`;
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
    const representative = representativeRow(group, featureCol, scoreCol);

    const row: string[] = [];
    const conflicts: boolean[] = [];
    for (let c = 0; c < width; c++) {
      if (c === featureCol) {
        row[c] = ids.join(", ");
        conflicts[c] = false;
      } else if (c === compoundCol || c === smilesCol) {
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
