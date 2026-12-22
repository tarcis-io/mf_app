import { describe, expect, it } from "vitest";

import {
  canGroupFeatures,
  GNPS_GROUP,
  groupFeatures,
  MZMINE_GROUP,
} from "./group-features";

describe("canGroupFeatures", () => {
  it("is true when the spec's Feature ID, Compound, and SMILES columns are present", () => {
    expect(
      canGroupFeatures(
        ["Feature ID", "Compound MZmine", "SMILES MZmine"],
        MZMINE_GROUP,
      ),
    ).toBe(true);
  });

  it("matches the required columns case- and whitespace-insensitively", () => {
    expect(
      canGroupFeatures(
        ["  feature id ", "COMPOUND MZmine", "smiles mzmine", "Score MZmine"],
        MZMINE_GROUP,
      ),
    ).toBe(true);
  });

  it("is false when any required column is missing", () => {
    expect(canGroupFeatures(["Feature ID", "Compound MZmine"], MZMINE_GROUP)).toBe(false);
    expect(canGroupFeatures(["Compound MZmine", "SMILES MZmine"], MZMINE_GROUP)).toBe(false);
    expect(canGroupFeatures(["sample", "intensity"], MZMINE_GROUP)).toBe(false);
  });

  it("keys off the spec: MZmine columns don't satisfy the GNPS variant and vice versa", () => {
    const mzmineOnly = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    expect(canGroupFeatures(mzmineOnly, MZMINE_GROUP)).toBe(true);
    expect(canGroupFeatures(mzmineOnly, GNPS_GROUP)).toBe(false);

    const gnpsOnly = ["Feature ID", "Compound GNPS", "SMILES GNPS"];
    expect(canGroupFeatures(gnpsOnly, GNPS_GROUP)).toBe(true);
    expect(canGroupFeatures(gnpsOnly, MZMINE_GROUP)).toBe(false);
  });
});

describe("groupFeatures (MZmine spec)", () => {
  it("returns rows unchanged (no conflicts) when the required columns are absent", () => {
    const header = ["sample", "intensity"];
    const rows = [
      ["S1", "1200"],
      ["S2", "980"],
    ];

    const result = groupFeatures(header, rows, [MZMINE_GROUP]);

    expect(result.rows).toEqual(rows);
    expect(result.conflicts).toEqual([
      [false, false],
      [false, false],
    ]);
  });

  it("merges rows sharing Compound MZmine + SMILES MZmine, joining sorted Feature IDs", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Score MZmine", "Adduct"];
    const rows = [
      ["234", "caffeine", "C8H10", "0.5", "M+H"],
      ["123", "caffeine", "C8H10", "0.9", "M+H"],
      ["345", "caffeine", "C8H10", "0.7", "M+Na"],
      ["999", "glucose", "C6H12O6", "0.8", "M-H"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [MZMINE_GROUP]);

    expect(out).toHaveLength(2);

    expect(out[0]![0]).toBe("123, 234, 345");
    expect(out[0]![1]).toBe("caffeine");
    expect(out[0]![2]).toBe("C8H10");
    // Representative is the max-Score row (123 → 0.9); its Adduct ("M+H") wins.
    expect(out[0]![3]).toBe("0.9");
    expect(out[0]![4]).toBe("M+H");

    expect(conflicts[0]).toEqual([false, false, false, true, true]);

    expect(out[1]).toEqual(["999", "glucose", "C6H12O6", "0.8", "M-H"]);
    expect(conflicts[1]).toEqual([false, false, false, false, false]);
  });

  it("does not flag a column the merged rows agree on", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Adduct", "Score MZmine"];
    const rows = [
      ["1", "c", "s", "M+H", "0.1"],
      ["2", "c", "s", "M+H", "0.2"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [MZMINE_GROUP]);

    expect(out[0]).toEqual(["1, 2", "c", "s", "M+H", "0.2"]);
    expect(conflicts[0]).toEqual([false, false, false, false, true]);
  });

  it("compares the grouping key case-sensitively (different case does NOT merge)", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    const rows = [
      ["1", "Caffeine", "C8H10"],
      ["2", "caffeine", "C8H10"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [MZMINE_GROUP]);

    expect(out).toEqual([
      ["1", "Caffeine", "C8H10"],
      ["2", "caffeine", "C8H10"],
    ]);
    expect(conflicts).toEqual([
      [false, false, false],
      [false, false, false],
    ]);
  });

  it("uses the first (sorted) Feature ID as representative when there is no Score column", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Adduct"];
    const rows = [
      ["234", "x", "s", "A"],
      ["123", "x", "s", "B"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [MZMINE_GROUP]);

    expect(out[0]).toEqual(["123, 234", "x", "s", "B"]);
    expect(conflicts[0]).toEqual([false, false, false, true]);
  });

  it("sorts merged Feature IDs in natural numeric order (2 before 10)", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    const rows = [
      ["10", "c", "s"],
      ["2", "c", "s"],
      ["1", "c", "s"],
    ];

    expect(groupFeatures(header, rows, [MZMINE_GROUP]).rows[0]![0]).toBe("1, 2, 10");
  });

  it("de-duplicates repeated Feature IDs within a group", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    const rows = [
      ["5", "c", "s"],
      ["5", "c", "s"],
      ["6", "c", "s"],
    ];

    expect(groupFeatures(header, rows, [MZMINE_GROUP]).rows[0]![0]).toBe("5, 6");
  });

  it("treats non-numeric scores as lowest when choosing the representative", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Score MZmine", "Note"];
    const rows = [
      ["1", "c", "s", "n/a", "from-1"],
      ["2", "c", "s", "0.3", "from-2"],
    ];

    expect(groupFeatures(header, rows, [MZMINE_GROUP]).rows[0]![4]).toBe("from-2");
  });
});

describe("groupFeatures (GNPS spec)", () => {
  it("groups by the GNPS columns and uses Score GNPS for the representative", () => {
    const header = ["Feature ID", "Compound GNPS", "SMILES GNPS", "Score GNPS", "Adduct"];
    const rows = [
      ["234", "caffeine", "C8H10", "0.5", "M+H"],
      ["123", "caffeine", "C8H10", "0.9", "M+Na"],
      ["999", "glucose", "C6H12O6", "0.8", "M-H"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [GNPS_GROUP]);

    expect(out).toHaveLength(2);
    expect(out[0]![0]).toBe("123, 234");
    expect(out[0]![4]).toBe("M+Na"); // representative = max Score GNPS (123 → 0.9)
    expect(conflicts[0]).toEqual([false, false, false, true, true]);
  });

  it("ignores the MZmine columns entirely (only the GNPS key groups)", () => {
    const header = ["Feature ID", "Compound MZmine", "Compound GNPS", "SMILES GNPS"];
    const rows = [
      ["1", "mz-a", "gnps-x", "S"],
      ["2", "mz-b", "gnps-x", "S"],
    ];

    const { rows: out } = groupFeatures(header, rows, [GNPS_GROUP]);

    expect(out).toHaveLength(1);
    expect(out[0]![0]).toBe("1, 2");
  });
});

describe("groupFeatures (both specs combined)", () => {
  const header = [
    "Feature ID",
    "Compound MZmine",
    "SMILES MZmine",
    "Score MZmine",
    "Compound GNPS",
    "SMILES GNPS",
    "Score GNPS",
    "Adduct",
  ];

  it("merges only rows where all four key columns match", () => {
    const rows = [
      ["1", "cMZ", "sMZ", "0.2", "cG", "sG", "0.5", "M+H"],
      ["2", "cMZ", "sMZ", "0.9", "cG", "sG", "0.1", "M+H"], // same all four → merges with 1
      ["3", "cMZ", "sMZ", "0.3", "cG", "sGx", "0.4", "M+Na"], // SMILES GNPS differs → separate
    ];

    const { rows: out } = groupFeatures(header, rows, [MZMINE_GROUP, GNPS_GROUP]);

    expect(out).toHaveLength(2);
    expect(out[0]![0]).toBe("1, 2");
    expect(out[1]![0]).toBe("3");
  });

  it("is stricter than either single grouping", () => {
    const rows = [
      ["1", "c", "s", "0", "gA", "sgA", "0", ""],
      ["2", "c", "s", "0", "gB", "sgB", "0", ""], // same MZmine key, different GNPS key
    ];

    // MZmine alone merges; GNPS alone merges differently; both together do not.
    expect(groupFeatures(header, rows, [MZMINE_GROUP]).rows).toHaveLength(1);
    expect(groupFeatures(header, rows, [MZMINE_GROUP, GNPS_GROUP]).rows).toHaveLength(2);
  });

  it("picks the representative by the biggest score across BOTH score columns", () => {
    const rows = [
      // Row 1's best score is 0.5 (from GNPS); row 2's best is 0.9 (from MZmine).
      ["1", "cMZ", "sMZ", "0.2", "cG", "sG", "0.5", "keep-1"],
      ["2", "cMZ", "sMZ", "0.9", "cG", "sG", "0.1", "keep-2"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, [
      MZMINE_GROUP,
      GNPS_GROUP,
    ]);

    // Row 2 wins (0.9 is the biggest of all four scores), so its values show.
    expect(out[0]![3]).toBe("0.9"); // Score MZmine (rep = row 2)
    expect(out[0]![6]).toBe("0.1"); // Score GNPS (rep = row 2)
    expect(out[0]![7]).toBe("keep-2"); // Adduct column (rep = row 2)

    // All four key columns are shared → never flagged; the differing scores are.
    expect(conflicts[0]![1]).toBe(false); // Compound MZmine
    expect(conflicts[0]![2]).toBe(false); // SMILES MZmine
    expect(conflicts[0]![4]).toBe(false); // Compound GNPS
    expect(conflicts[0]![5]).toBe(false); // SMILES GNPS
    expect(conflicts[0]![3]).toBe(true); // Score MZmine differs
    expect(conflicts[0]![6]).toBe(true); // Score GNPS differs
  });
});
