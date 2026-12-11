import { describe, expect, it } from "vitest";

import { parseCsv } from "./parse-csv";

describe("parseCsv", () => {
  it("splits a simple comma-separated file into header + rows", () => {
    expect(parseCsv("a,b,c\n1,2,3\n4,5,6")).toEqual({
      header: ["a", "b", "c"],
      rows: [
        ["1", "2", "3"],
        ["4", "5", "6"],
      ],
    });
  });

  it("treats the first row as the header and the rest as data", () => {
    const parsed = parseCsv("name,score\nAlanine,0.98");
    expect(parsed.header).toEqual(["name", "score"]);
    expect(parsed.rows).toEqual([["Alanine", "0.98"]]);
  });

  it("does not emit a spurious empty row for a trailing newline", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual({
      header: ["a", "b"],
      rows: [["1", "2"]],
    });
  });

  it("accepts CRLF line endings", () => {
    expect(parseCsv("a,b\r\n1,2\r\n3,4")).toEqual({
      header: ["a", "b"],
      rows: [
        ["1", "2"],
        ["3", "4"],
      ],
    });
  });

  it("keeps commas inside a quoted field", () => {
    expect(parseCsv('name,note\n"Smith, Jane",hello')).toEqual({
      header: ["name", "note"],
      rows: [["Smith, Jane", "hello"]],
    });
  });

  it("keeps newlines inside a quoted field", () => {
    expect(parseCsv('a,b\n"line1\nline2",x')).toEqual({
      header: ["a", "b"],
      rows: [["line1\nline2", "x"]],
    });
  });

  it("unescapes a doubled quote inside a quoted field", () => {
    expect(parseCsv('a\n"he said ""hi"""')).toEqual({
      header: ["a"],
      rows: [['he said "hi"']],
    });
  });

  it("pads short rows and truncates long rows to the header width", () => {
    // A ragged file still renders a clean rectangular grid.
    expect(parseCsv("a,b,c\n1,2\n1,2,3,4")).toEqual({
      header: ["a", "b", "c"],
      rows: [
        ["1", "2", ""],
        ["1", "2", "3"],
      ],
    });
  });

  it("preserves empty fields between commas", () => {
    expect(parseCsv("a,b,c\n1,,3")).toEqual({
      header: ["a", "b", "c"],
      rows: [["1", "", "3"]],
    });
  });

  it("returns an empty result for empty or whitespace-only input", () => {
    expect(parseCsv("")).toEqual({ header: [], rows: [] });
    expect(parseCsv("   \n  ")).toEqual({ header: [], rows: [] });
  });

  it("returns a header with no rows when only the header line is present", () => {
    expect(parseCsv("a,b,c")).toEqual({ header: ["a", "b", "c"], rows: [] });
  });

  it("parses a quoted field at end-of-input with no trailing newline", () => {
    expect(parseCsv('a,b\n"x","y"')).toEqual({
      header: ["a", "b"],
      rows: [["x", "y"]],
    });
  });

  it("strips a leading UTF-8 BOM so it isn't glued to the first header cell", () => {
    // Excel and some mzmine/GNPS exports prepend a BOM (U+FEFF). Without
    // stripping it, the first header would be "﻿name" and a header-name
    // lookup would miss it.
    expect(parseCsv("﻿name,score\nAla,0.9")).toEqual({
      header: ["name", "score"],
      rows: [["Ala", "0.9"]],
    });
  });

  it("treats a BOM-only input as empty", () => {
    expect(parseCsv("﻿")).toEqual({ header: [], rows: [] });
  });
});
