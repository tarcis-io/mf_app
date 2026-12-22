import { describe, expect, it } from "vitest";

import { columnDistribution } from "./column-distribution";

describe("columnDistribution", () => {
  it("counts occurrences of each value in the column, largest first", () => {
    // The spec example: three rows "Carbohydrates", two "Fatty acids".
    const rows = [
      ["123", "Carbohydrates"],
      ["234", "Carbohydrates"],
      ["235", "Carbohydrates"],
      ["667", "Fatty acids"],
      ["567", "Fatty acids"],
    ];

    expect(columnDistribution(rows, 1)).toEqual([
      { label: "Carbohydrates", count: 3 },
      { label: "Fatty acids", count: 2 },
    ]);
  });

  it("ignores blank and whitespace-only cells (unclassified rows aren't a class)", () => {
    const rows = [["Alkaloids"], [""], ["   "], ["Alkaloids"]];

    expect(columnDistribution(rows, 0)).toEqual([{ label: "Alkaloids", count: 2 }]);
  });

  it("treats a missing cell (short row) as blank", () => {
    const rows = [["a", "Terpenes"], ["b"]]; // second row has no column 1

    expect(columnDistribution(rows, 1)).toEqual([{ label: "Terpenes", count: 1 }]);
  });

  it("breaks count ties by label so the order is stable", () => {
    const rows = [["b"], ["a"], ["c"]]; // all count 1

    expect(columnDistribution(rows, 0)).toEqual([
      { label: "a", count: 1 },
      { label: "b", count: 1 },
      { label: "c", count: 1 },
    ]);
  });

  it("returns all values unchanged when there are 9 or fewer", () => {
    const rows = Array.from({ length: 9 }, (_, i) => [`class-${i}`]);

    const result = columnDistribution(rows, 0);
    expect(result).toHaveLength(9);
    expect(result.some((s) => s.label === "Others")).toBe(false);
  });

  it("keeps the top 9 and rolls the rest into 'Others' when there are more than 9", () => {
    // 12 distinct values: counts 12,11,...,1 so the ranking is unambiguous.
    const rows: string[][] = [];
    for (let value = 1; value <= 12; value++) {
      for (let n = 0; n < value; n++) rows.push([`v${value}`]);
    }

    const result = columnDistribution(rows, 0);

    // 9 named + Others = 10 slices max.
    expect(result).toHaveLength(10);
    expect(result.slice(0, 9).map((s) => s.label)).toEqual([
      "v12", "v11", "v10", "v9", "v8", "v7", "v6", "v5", "v4",
    ]);
    // "Others" aggregates v3 + v2 + v1 = 3 + 2 + 1 = 6.
    expect(result[9]).toEqual({ label: "Others", count: 6 });
  });

  it("returns an empty distribution when the column has no values", () => {
    expect(columnDistribution([["", ""], ["  ", ""]], 0)).toEqual([]);
    expect(columnDistribution([], 0)).toEqual([]);
  });
});
