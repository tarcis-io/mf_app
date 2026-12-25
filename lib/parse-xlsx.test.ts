import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { parseWorkbook, parseXlsx } from "./parse-xlsx";

/**
 * Build a minimal but valid `.xlsx` (ZIP of the given XML parts) in-memory, so
 * the tests exercise the real unzip + XML path without binary fixtures on disk.
 * Entries are DEFLATE-compressed (the method a real writer uses); the reader
 * ignores the CRC, so a zero CRC is fine here and keeps the builder tiny.
 */
function makeXlsx(parts: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(parts)) {
    const data = enc.encode(content);
    const compressed = deflateRawSync(data);
    const nameBytes = enc.encode(name);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header signature
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(8, 8); // method: DEFLATE
    local.writeUInt32LE(0, 14); // crc-32 (ignored by the reader)
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(
      Buffer.concat([local, Buffer.from(nameBytes), Buffer.from(compressed)]),
    );

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central dir header signature
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(8, 10); // method: DEFLATE
    central.writeUInt32LE(0, 16); // crc-32
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42); // local header offset
    centrals.push(Buffer.concat([central, Buffer.from(nameBytes)]));

    offset += locals[locals.length - 1]!.length;
  }

  const localPart = Buffer.concat(locals);
  const centralPart = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end-of-central-directory signature
  eocd.writeUInt16LE(centrals.length, 8); // entries on this disk
  eocd.writeUInt16LE(centrals.length, 10); // total entries
  eocd.writeUInt32LE(centralPart.length, 12); // central dir size
  eocd.writeUInt32LE(localPart.length, 16); // central dir offset

  return new Uint8Array(Buffer.concat([localPart, centralPart, eocd]));
}

/**
 * Build a ZIP with one entry whose header declares DEFLATE (method 8) but whose
 * stored payload is `payload` verbatim — so the framing is valid but inflating
 * the entry fails. Used to exercise the reader's handling of a corrupt (not
 * merely absent) archive, which `makeXlsx` can't produce because it always
 * writes real deflate output.
 */
function makeDeflateEntryXlsx(name: string, payload: Uint8Array): Uint8Array {
  const enc = new TextEncoder();
  const nameBytes = enc.encode(name);

  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); // local file header signature
  local.writeUInt16LE(20, 4); // version needed
  local.writeUInt16LE(8, 8); // method: DEFLATE (so the reader inflates it)
  local.writeUInt32LE(0, 14); // crc-32 (ignored by the reader)
  local.writeUInt32LE(payload.length, 18); // compressed size
  local.writeUInt32LE(0, 22); // uncompressed size (unused by the reader)
  local.writeUInt16LE(nameBytes.length, 26);
  const localRecord = Buffer.concat([
    local,
    Buffer.from(nameBytes),
    Buffer.from(payload),
  ]);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); // central dir header signature
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(8, 10); // method: DEFLATE
  central.writeUInt32LE(0, 16); // crc-32
  central.writeUInt32LE(payload.length, 20); // compressed size
  central.writeUInt32LE(0, 24); // uncompressed size
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42); // local header offset
  const centralRecord = Buffer.concat([central, Buffer.from(nameBytes)]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // end-of-central-directory signature
  eocd.writeUInt16LE(1, 8); // entries on this disk
  eocd.writeUInt16LE(1, 10); // total entries
  eocd.writeUInt32LE(centralRecord.length, 12); // central dir size
  eocd.writeUInt32LE(localRecord.length, 16); // central dir offset

  return new Uint8Array(Buffer.concat([localRecord, centralRecord, eocd]));
}

/** Standard rels wiring: rId1 → the given first sheet, plus optional extra sheets. */
function workbookParts(opts: {
  sheets: { name: string; path: string }[];
  sharedStrings?: string;
  worksheets: Record<string, string>;
}): Record<string, string> {
  const sheetTags = opts.sheets
    .map(
      (s, i) =>
        `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  const relTags = opts.sheets
    .map(
      (s, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${s.path}"/>`,
    )
    .join("");

  const parts: Record<string, string> = {
    "xl/workbook.xml": `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${relTags}</Relationships>`,
    ...opts.worksheets,
  };
  if (opts.sharedStrings !== undefined) {
    parts["xl/sharedStrings.xml"] = opts.sharedStrings;
  }
  return parts;
}

/** A worksheet wrapping the given `<row>...` body. */
function sheet(rowsXml: string): string {
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
}

describe("parseXlsx", () => {
  it("reads inline strings and numbers into header + rows", () => {
    // The shape openpyxl (and the mf engine) emits: t="inlineStr" with nested
    // <is><t>, numbers as t="n" (or untyped) in <v>.
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>compound</t></is></c><c r="B1" t="inlineStr"><is><t>score</t></is></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>Alanine</t></is></c><c r="B2" t="n"><v>0.98</v></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["compound", "score"],
      rows: [["Alanine", "0.98"]],
    });
  });

  it("resolves shared strings (t=\"s\" indices)", () => {
    // The shape Excel and most writers emit: strings live once in
    // sharedStrings.xml and cells reference them by index.
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        sharedStrings: `<sst><si><t>compound</t></si><si><t>score</t></si><si><t>Alanine</t></si></sst>`,
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>` +
              `<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="n"><v>0.98</v></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["compound", "score"],
      rows: [["Alanine", "0.98"]],
    });
  });

  it("reads only the FIRST worksheet (by workbook order), ignoring the rest", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [
          { name: "Annotations", path: "worksheets/sheet1.xml" },
          { name: "Other", path: "worksheets/sheet2.xml" },
        ],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>real</t></is></c></row>`,
          ),
          "xl/worksheets/sheet2.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>DO_NOT_READ</t></is></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({ header: ["real"], rows: [] });
  });

  it("pads a column gap (a skipped cell like A,C) with an empty string", () => {
    // Row 2 has no B cell (an empty score). The B column must still be a "" so
    // the grid stays rectangular and aligned with the header.
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c><c r="C2" t="inlineStr"><is><t>z</t></is></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["a", "b", "c"],
      rows: [["x", "", "z"]],
    });
  });

  it("pads short rows and truncates long rows to the header width", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c><c r="C1" t="inlineStr"><is><t>c</t></is></c></row>` +
              `<row r="2"><c r="A2" t="n"><v>1</v></c><c r="B2" t="n"><v>2</v></c></row>` +
              `<row r="3"><c r="A3" t="n"><v>1</v></c><c r="B3" t="n"><v>2</v></c><c r="C3" t="n"><v>3</v></c><c r="D3" t="n"><v>4</v></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["a", "b", "c"],
      rows: [
        ["1", "2", ""],
        ["1", "2", "3"],
      ],
    });
  });

  it("decodes XML entities in both shared and inline strings", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        sharedStrings: `<sst><si><t>a &amp; b</t></si></sst>`,
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="s"><v>0</v></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>&quot;q&quot; &lt;x&gt; &#945;</t></is></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["a & b"],
      rows: [['"q" <x> α']],
    });
  });

  it("treats a self-closing empty cell as an empty string", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>x</t></is></c><c r="B2"/></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({
      header: ["a", "b"],
      rows: [["x", ""]],
    });
  });

  it("returns an empty result for a sheet with no rows", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: { "xl/worksheets/sheet1.xml": sheet("") },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({ header: [], rows: [] });
  });

  it("returns a header with no rows when only the header row is present", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>only</t></is></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({ header: ["only"], rows: [] });
  });

  it("falls back to xl/worksheets/sheet1.xml when the workbook rels can't be resolved", () => {
    // No workbook.xml / rels at all: the reader should still find the
    // conventional first-sheet path rather than throwing.
    const xlsx = makeXlsx({
      "xl/worksheets/sheet1.xml": sheet(
        `<row r="1"><c r="A1" t="inlineStr"><is><t>fallback</t></is></c></row>`,
      ),
    });

    expect(parseXlsx(xlsx)).toEqual({ header: ["fallback"], rows: [] });
  });

  it("resolves a root-absolute relationship target (leading slash)", () => {
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "/xl/worksheets/sheet1.xml" }],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>abs</t></is></c></row>`,
          ),
        },
      }),
    );

    expect(parseXlsx(xlsx)).toEqual({ header: ["abs"], rows: [] });
  });

  it("throws when the bytes aren't a ZIP archive (so the caller shows an error)", () => {
    expect(() => parseXlsx(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(
      /ZIP/i,
    );
  });

  it("renders an empty cell for a shared-string index outside the table", () => {
    // A cell references shared-string index 9 but the table has only two entries
    // (0,1). An out-of-range index must read as "" (a tolerant display reader),
    // not crash or surface a neighbouring string. A negative index (−1) is the
    // other boundary and must do the same.
    const xlsx = makeXlsx(
      workbookParts({
        sheets: [{ name: "Annotations", path: "worksheets/sheet1.xml" }],
        sharedStrings: `<sst><si><t>a</t></si><si><t>b</t></si></sst>`,
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>9</v></c><c r="C1" t="s"><v>-1</v></c></row>`,
          ),
        },
      }),
    );

    // Header only (one row); the in-range index resolves, the out-of-range and
    // negative ones blank out.
    expect(parseXlsx(xlsx)).toEqual({ header: ["a", "", ""], rows: [] });
  });

  it("throws when a DEFLATE entry's payload is corrupt (valid ZIP framing, bad bytes)", () => {
    // Distinct from "not a ZIP": the central directory and local header are
    // well-formed and declare method 8 (DEFLATE), but the stored payload isn't
    // valid deflate data — so inflating it throws. The reader surfaces that
    // rather than returning a half-read sheet, so the caller shows its error.
    const corrupt = makeDeflateEntryXlsx(
      "xl/worksheets/sheet1.xml",
      new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    );
    expect(() => parseXlsx(corrupt)).toThrow();
  });
});

describe("parseWorkbook", () => {
  /** A two-sheet workbook: "Annotations" (sheet1) and "Abundances" (sheet2). */
  function twoSheetWorkbook() {
    return makeXlsx(
      workbookParts({
        sheets: [
          { name: "Annotations", path: "worksheets/sheet1.xml" },
          { name: "Abundances", path: "worksheets/sheet2.xml" },
        ],
        worksheets: {
          "xl/worksheets/sheet1.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>compound</t></is></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>Alanine</t></is></c></row>`,
          ),
          "xl/worksheets/sheet2.xml": sheet(
            `<row r="1"><c r="A1" t="inlineStr"><is><t>sample</t></is></c><c r="B1" t="inlineStr"><is><t>intensity</t></is></c></row>` +
              `<row r="2"><c r="A2" t="inlineStr"><is><t>S1</t></is></c><c r="B2" t="n"><v>1200</v></c></row>`,
          ),
        },
      }),
    );
  }

  it("reads the first sheet and a named sheet from one unzip", () => {
    const wb = parseWorkbook(twoSheetWorkbook());

    expect(wb.firstSheet()).toEqual({
      header: ["compound"],
      rows: [["Alanine"]],
    });
    expect(wb.sheet("Abundances")).toEqual({
      header: ["sample", "intensity"],
      rows: [["S1", "1200"]],
    });
  });

  it("lists the worksheet display names in workbook order", () => {
    const wb = parseWorkbook(twoSheetWorkbook());

    expect(wb.sheetNames()).toEqual(["Annotations", "Abundances"]);
  });

  it("matches a sheet name case-insensitively", () => {
    const wb = parseWorkbook(twoSheetWorkbook());

    // The page asks for "abundances"; the workbook tab is "Abundances".
    expect(wb.sheet("abundances")).toEqual({
      header: ["sample", "intensity"],
      rows: [["S1", "1200"]],
    });
  });

  it("returns null for a sheet the workbook doesn't have", () => {
    const wb = parseWorkbook(twoSheetWorkbook());

    expect(wb.sheet("Nope")).toBeNull();
  });

  it("firstSheet() falls back to sheet1.xml when the workbook rels are missing", () => {
    const wb = parseWorkbook(
      makeXlsx({
        "xl/worksheets/sheet1.xml": sheet(
          `<row r="1"><c r="A1" t="inlineStr"><is><t>fallback</t></is></c></row>`,
        ),
      }),
    );

    expect(wb.firstSheet()).toEqual({ header: ["fallback"], rows: [] });
    // With no sheet map, a named lookup can't resolve and the name list is empty.
    expect(wb.sheet("Abundances")).toBeNull();
    expect(wb.sheetNames()).toEqual([]);
  });

  it("throws on non-ZIP bytes (one failure covers every sheet)", () => {
    expect(() => parseWorkbook(new Uint8Array([1, 2, 3]))).toThrow(/ZIP/i);
  });
});
