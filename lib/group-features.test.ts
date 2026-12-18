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

    const result = groupFeatures(header, rows, MZMINE_GROUP);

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

    const { rows: out, conflicts } = groupFeatures(header, rows, MZMINE_GROUP);

    // The three caffeine rows collapse (first-appearance order), glucose stays.
    expect(out).toHaveLength(2);

    // Feature IDs merged + sorted; Compound/SMILES show the shared value.
    expect(out[0]![0]).toBe("123, 234, 345");
    expect(out[0]![1]).toBe("caffeine");
    expect(out[0]![2]).toBe("C8H10");
    // Representative is the max-Score row (123 → 0.9); its Adduct ("M+H") wins.
    expect(out[0]![3]).toBe("0.9");
    expect(out[0]![4]).toBe("M+H");

    // Feature ID / Compound / SMILES never conflict; Score and Adduct disagree.
    expect(conflicts[0]).toEqual([false, false, false, true, true]);

    // The lone glucose row passes through unflagged.
    expect(out[1]).toEqual(["999", "glucose", "C6H12O6", "0.8", "M-H"]);
    expect(conflicts[1]).toEqual([false, false, false, false, false]);
  });

  it("does not flag a column the merged rows agree on", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Adduct", "Score MZmine"];
    const rows = [
      ["1", "c", "s", "M+H", "0.1"],
      ["2", "c", "s", "M+H", "0.2"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, MZMINE_GROUP);

    expect(out[0]).toEqual(["1, 2", "c", "s", "M+H", "0.2"]); // Adduct agrees; Score max = 0.2
    expect(conflicts[0]).toEqual([false, false, false, false, true]);
  });

  it("compares the grouping key case-sensitively (different case does NOT merge)", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    const rows = [
      ["1", "Caffeine", "C8H10"],
      ["2", "caffeine", "C8H10"],
    ];

    const { rows: out, conflicts } = groupFeatures(header, rows, MZMINE_GROUP);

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

    const { rows: out, conflicts } = groupFeatures(header, rows, MZMINE_GROUP);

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

    expect(groupFeatures(header, rows, MZMINE_GROUP).rows[0]![0]).toBe("1, 2, 10");
  });

  it("de-duplicates repeated Feature IDs within a group", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine"];
    const rows = [
      ["5", "c", "s"],
      ["5", "c", "s"],
      ["6", "c", "s"],
    ];

    expect(groupFeatures(header, rows, MZMINE_GROUP).rows[0]![0]).toBe("5, 6");
  });

  it("treats non-numeric scores as lowest when choosing the representative", () => {
    const header = ["Feature ID", "Compound MZmine", "SMILES MZmine", "Score MZmine", "Note"];
    const rows = [
      ["1", "c", "s", "n/a", "from-1"],
      ["2", "c", "s", "0.3", "from-2"],
    ];

    expect(groupFeatures(header, rows, MZMINE_GROUP).rows[0]![4]).toBe("from-2");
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

    const { rows: out, conflicts } = groupFeatures(header, rows, GNPS_GROUP);

    expect(out).toHaveLength(2);
    expect(out[0]![0]).toBe("123, 234");
    // Representative is the max Score GNPS row (123 → 0.9); its Adduct wins.
    expect(out[0]![4]).toBe("M+Na");
    // Adduct and Score disagree across the merged rows → flagged.
    expect(conflicts[0]).toEqual([false, false, false, true, true]);
  });

  it("ignores the MZmine columns entirely (only the GNPS key groups)", () => {
    // Same Compound GNPS/SMILES GNPS but different Compound MZmine → still merge,
    // because the GNPS variant keys only off the GNPS columns.
    const header = ["Feature ID", "Compound MZmine", "Compound GNPS", "SMILES GNPS"];
    const rows = [
      ["1", "mz-a", "gnps-x", "S"],
      ["2", "mz-b", "gnps-x", "S"],
    ];

    const { rows: out } = groupFeatures(header, rows, GNPS_GROUP);

    expect(out).toHaveLength(1);
    expect(out[0]![0]).toBe("1, 2");
  });
});
