/**
 * A tiny, dependency-free reader for the one spreadsheet this app displays: the
 * first worksheet of a batch's `results.xlsx` (the Annotations table). The app
 * has no spreadsheet library and only this one call site, so a focused reader —
 * like {@link parseBatchDate}'s sibling CSV parser it replaces — beats pulling in
 * a dependency.
 *
 * An `.xlsx` is a ZIP of XML parts (OOXML / SpreadsheetML). This reads only what
 * a display table needs:
 *   - unzip the archive (DEFLATE via `node:zlib`; see {@link unzip});
 *   - find the workbook's FIRST sheet (`xl/workbook.xml` → its relationships);
 *   - resolve shared strings (`xl/sharedStrings.xml`), if the file uses them;
 *   - read that sheet's cells into a header row + data rows.
 *
 * It is SERVER-ONLY: it uses `node:zlib` and is called from a Server Component
 * (the batch detail page), never shipped to the browser. Like the old CSV
 * parser it's a *display* reader — every cell comes back as a string and it does
 * something reasonable on odd input rather than throwing, because the file comes
 * from mf_service, not from user input to validate. It throws only when the bytes
 * aren't a usable ZIP/workbook at all, so the caller can show its error state.
 */

import { inflateRawSync } from "node:zlib";

/** A parsed sheet: the header row's cells, and a row-major grid of the data rows. */
export interface ParsedSheet {
  /** The first row, treated as column headers (empty array if the sheet is empty). */
  header: string[];
  /** The remaining rows, each padded/truncated to `header.length` cells. */
  rows: string[][];
}

// --- Minimal ZIP reader (central directory + DEFLATE/stored entries) ----------

/** One decompressed archive entry, keyed by its name, as raw bytes. */
type ZipEntries = Map<string, Uint8Array>;

const CENTRAL_DIR_SIGNATURE = 0x02014b50; // "PK\x01\x02"
const END_OF_CENTRAL_DIR_SIGNATURE = 0x06054b50; // "PK\x05\x06"

/**
 * Inflate every entry of a ZIP archive into a name→bytes map. Walks the central
 * directory (authoritative, unlike scanning local headers) at the end of the
 * file. Supports the only two methods a real `.xlsx` uses: stored (0) and
 * DEFLATE (8). Throws if the bytes don't end with a central directory — i.e.
 * aren't a ZIP at all.
 */
function unzip(bytes: Uint8Array): ZipEntries {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view, bytes.length);
  if (eocd === -1) {
    throw new Error("not a ZIP archive (no end-of-central-directory record)");
  }

  const entryCount = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true); // start of the central directory

  const entries: ZipEntries = new Map();
  for (let i = 0; i < entryCount; i++) {
    if (view.getUint32(offset, true) !== CENTRAL_DIR_SIGNATURE) break;

    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const name = utf8(bytes.subarray(offset + 46, offset + 46 + nameLength));

    // The compressed payload sits after the LOCAL header, whose own name/extra
    // lengths can differ from the central record's — read them locally.
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);

    entries.set(name, method === 0 ? raw : inflateRawSync(raw));

    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/**
 * Find the end-of-central-directory record by scanning backwards from EOF for
 * its signature. Scanning (rather than assuming a fixed position) tolerates the
 * variable-length trailing comment the record may carry. Returns its offset, or
 * -1 if absent.
 */
function findEndOfCentralDirectory(view: DataView, length: number): number {
  // The record is >= 22 bytes; its comment (and thus the max scan-back) is
  // bounded by a 16-bit length, so 22 + 65535 is the farthest it can start.
  const minOffset = Math.max(0, length - 22 - 0xffff);
  for (let i = length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === END_OF_CENTRAL_DIR_SIGNATURE) return i;
  }
  return -1;
}

// --- XML helpers (regex-based; these parts are small, flat, machine-generated) -

/** Decode the five XML predefined entities plus numeric (`&#..;`/`&#x..;`) ones. */
function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (match, body: string) => {
    switch (body) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    return match; // unknown entity: leave verbatim
  });
}

/** Concatenate and decode the text of every `<t>` element in a fragment (an `<si>` or `<is>`). */
function textContent(fragment: string): string {
  let result = "";
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(fragment)) !== null) {
    if (match[1] !== undefined) result += decodeXmlEntities(match[1]);
  }
  return result;
}

/** Read an attribute's value from an element's opening tag (e.g. `r`, `t`, `Id`). */
function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? match[1] : undefined;
}

// --- Workbook navigation -------------------------------------------------------

const UTF8 = new TextDecoder("utf-8");
function utf8(bytes: Uint8Array): string {
  return UTF8.decode(bytes);
}

/**
 * Resolve the path of the workbook's FIRST worksheet. `xl/workbook.xml` lists
 * the sheets in display order; the first `<sheet>`'s `r:id` is looked up in
 * `xl/_rels/workbook.xml.rels` to get the part path. Falls back to the
 * conventional `xl/worksheets/sheet1.xml` if anything is missing.
 */
function firstSheetPath(entries: ZipEntries): string {
  const FALLBACK = "xl/worksheets/sheet1.xml";
  const workbook = entries.get("xl/workbook.xml");
  const rels = entries.get("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return FALLBACK;

  const firstSheet = /<sheet\b[^>]*>/.exec(utf8(workbook));
  const relId = firstSheet ? attr(firstSheet[0], "r:id") : undefined;
  if (!relId) return FALLBACK;

  // Find the relationship with that Id and read its Target.
  const relsXml = utf8(rels);
  const re = /<Relationship\b[^>]*>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(relsXml)) !== null) {
    if (attr(match[0], "Id") === relId) {
      const target = attr(match[0], "Target");
      if (target) return normalizeTarget(target);
    }
  }
  return FALLBACK;
}

/**
 * Turn a relationship `Target` into a zip entry key. Targets are relative to
 * `xl/` (the rels file lives in `xl/_rels/`), except an absolute `/xl/...`
 * target which is root-relative. Strip any leading `/` or `./`.
 */
function normalizeTarget(target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  return `xl/${target.replace(/^\.?\//, "")}`;
}

/**
 * Parse `xl/sharedStrings.xml` into an index→string table. Absent when the
 * writer inlines its strings (e.g. openpyxl), so an empty table is fine.
 */
function parseSharedStrings(entries: ZipEntries): string[] {
  const part = entries.get("xl/sharedStrings.xml");
  if (!part) return [];
  const xml = utf8(part);
  const strings: string[] = [];
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    strings.push(match[1] !== undefined ? textContent(match[1]) : "");
  }
  return strings;
}

// --- Column references ---------------------------------------------------------

/**
 * Zero-based column index from a cell reference's letters (`A`→0, `B`→1, …,
 * `Z`→25, `AA`→26). Ignores the trailing row number. Returns -1 if there are no
 * letters (so the caller falls back to sequential placement).
 */
function columnIndex(cellRef: string | undefined): number {
  if (!cellRef) return -1;
  let index = 0;
  let sawLetter = false;
  for (const ch of cellRef) {
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) {
      index = index * 26 + (code - 64);
      sawLetter = true;
    } else if (code >= 97 && code <= 122) {
      index = index * 26 + (code - 96);
      sawLetter = true;
    } else {
      break; // reached the row digits
    }
  }
  return sawLetter ? index - 1 : -1;
}

// --- Cell + row parsing --------------------------------------------------------

/** Resolve one `<c>` cell's display text from its type, value, and the shared-string table. */
function cellText(cellTag: string, cellBody: string, shared: string[]): string {
  const type = attr(cellTag, "t");

  // Inline string: text lives in a nested <is> (as <t> elements).
  if (type === "inlineStr") return textContent(cellBody);

  // Shared string: <v> is an index into the shared-strings table.
  if (type === "s") {
    const index = Number.parseInt(valueOf(cellBody), 10);
    return Number.isInteger(index) && index >= 0 && index < shared.length
      ? shared[index]!
      : "";
  }

  // Formula-string result (`str`) and booleans (`b`) carry their text in <v>;
  // numbers (`n` or untyped) do too. For a display table the raw <v> text is
  // exactly what we want (a boolean reads as "1"/"0", matching the stored value).
  return valueOf(cellBody);
}

/** The decoded text of a cell's first `<v>` element, or "" if it has none. */
function valueOf(cellBody: string): string {
  const match = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(cellBody);
  return match ? decodeXmlEntities(match[1] ?? "") : "";
}

/** Parse one `<row>` into a dense array of cell strings, filling column gaps with "". */
function parseRow(rowXml: string, shared: string[]): string[] {
  const cells: string[] = [];
  let nextIndex = 0; // where a cell with no usable ref lands

  // Match a cell either as <c ...>...</c> or self-closing <c ... /> (empty cell).
  const re = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rowXml)) !== null) {
    const cellTag = match[1] ?? "";
    const cellBody = match[2] ?? "";

    const refIndex = columnIndex(attr(cellTag, "r"));
    const index = refIndex >= 0 ? refIndex : nextIndex;

    // Fill any skipped columns (a gap like A,C leaves B empty).
    while (cells.length < index) cells.push("");
    cells[index] = cellText(cellTag, cellBody, shared);
    nextIndex = index + 1;
  }
  return cells;
}

// --- Public entry point --------------------------------------------------------

/**
 * Parse the first worksheet of an `.xlsx` into a {@link ParsedSheet}. The first
 * row is the header; every data row is normalized to exactly `header.length`
 * cells (missing trailing cells become `""`, extra cells are dropped) so the
 * table renders a clean grid — the same contract the Annotations card expects.
 * An empty sheet yields an empty header and no rows.
 *
 * @param bytes the raw `.xlsx` file contents (a ZIP archive).
 * @throws if `bytes` isn't a usable ZIP/workbook (so the caller shows an error).
 */
export function parseXlsx(bytes: Uint8Array): ParsedSheet {
  const entries = unzip(bytes);
  const shared = parseSharedStrings(entries);

  const sheetPart = entries.get(firstSheetPath(entries));
  if (!sheetPart) {
    throw new Error("xlsx: first worksheet part not found");
  }
  const sheetXml = utf8(sheetPart);

  // Everything inside <sheetData> (absent on a truly empty sheet).
  const sheetData = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(sheetXml);
  if (!sheetData) return { header: [], rows: [] };

  const allRows: string[][] = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g;
  const sheetDataBody = sheetData[1] ?? "";
  let match: RegExpExecArray | null;
  while ((match = rowRe.exec(sheetDataBody)) !== null) {
    allRows.push(match[1] !== undefined ? parseRow(match[1], shared) : []);
  }

  if (allRows.length === 0) return { header: [], rows: [] };

  const [header, ...dataRows] = allRows;
  const width = header!.length;
  const rows = dataRows.map((cells) => {
    if (cells.length === width) return cells;
    if (cells.length < width) {
      return [...cells, ...Array(width - cells.length).fill("")];
    }
    return cells.slice(0, width);
  });

  return { header: header!, rows };
}
