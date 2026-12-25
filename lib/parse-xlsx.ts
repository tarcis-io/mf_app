/**
 * A tiny, dependency-free reader for the spreadsheet this app displays: the
 * batch's `massflowai.xlsx`, whose sheets ("Annotations" plus one or more
 * "abundances - <field>" tabs) the detail page renders as tables. With only this
 * one workbook to read, a focused reader beats pulling in a spreadsheet library.
 *
 * An `.xlsx` is a ZIP of XML parts (OOXML / SpreadsheetML). This reads only what
 * a display table needs:
 *   - unzip the archive (DEFLATE via `node:zlib`; see {@link unzip});
 *   - map sheet names → part paths (`xl/workbook.xml` → its relationships);
 *   - resolve shared strings (`xl/sharedStrings.xml`), if the file uses them;
 *   - read a sheet's cells into a header row + data rows.
 *
 * Open the archive once with {@link parseWorkbook}, then pull each sheet with
 * `.firstSheet()` / `.sheet(name)` — so a page showing several sheets unzips
 * only once. {@link parseXlsx} is kept as a first-sheet shortcut.
 *
 * It is SERVER-ONLY: it uses `node:zlib` and is called from a Server Component
 * (the batch detail page), never shipped to the browser. It's a *display*
 * reader — every cell comes back as a string and it does something reasonable on
 * odd input rather than throwing, because the file comes from mf_service, not
 * from user input to validate. It throws only when the bytes aren't a usable
 * ZIP/workbook at all, so the caller can show its error state.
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

/** One worksheet's position in the workbook: its display name and its part path. */
interface SheetRef {
  name: string;
  path: string;
}

/**
 * List the workbook's worksheets in display order, each with its display `name`
 * and resolved part `path`. `xl/workbook.xml` lists the `<sheet>`s (name +
 * `r:id`); each `r:id` is resolved to a Target in `xl/_rels/workbook.xml.rels`.
 * Returns `[]` if the workbook/rels parts are missing (callers fall back to the
 * conventional `sheet1.xml`).
 */
function listSheets(entries: ZipEntries): SheetRef[] {
  const workbook = entries.get("xl/workbook.xml");
  const rels = entries.get("xl/_rels/workbook.xml.rels");
  if (!workbook || !rels) return [];

  // relId → Target path, from the rels part.
  const relsXml = utf8(rels);
  const relPaths = new Map<string, string>();
  const relRe = /<Relationship\b[^>]*>/g;
  let rel: RegExpExecArray | null;
  while ((rel = relRe.exec(relsXml)) !== null) {
    const id = attr(rel[0], "Id");
    const target = attr(rel[0], "Target");
    if (id && target) relPaths.set(id, normalizeTarget(target));
  }

  const sheets: SheetRef[] = [];
  const sheetRe = /<sheet\b[^>]*>/g;
  const workbookXml = utf8(workbook);
  let sheet: RegExpExecArray | null;
  while ((sheet = sheetRe.exec(workbookXml)) !== null) {
    const name = attr(sheet[0], "name");
    const relId = attr(sheet[0], "r:id");
    const path = relId ? relPaths.get(relId) : undefined;
    if (name !== undefined && path !== undefined) sheets.push({ name, path });
  }
  return sheets;
}

/** The conventional first-worksheet path, used when the workbook/rels can't be read. */
const FALLBACK_SHEET_PATH = "xl/worksheets/sheet1.xml";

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

/**
 * Parse one worksheet's XML into a {@link ParsedSheet}: the first row is the
 * header, and every data row is normalized to exactly `header.length` cells
 * (missing trailing cells become `""`, extra cells dropped) so the table renders
 * a clean grid. An empty sheet yields an empty header and no rows.
 */
function parseSheetXml(sheetXml: string, shared: string[]): ParsedSheet {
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

// --- Public entry point --------------------------------------------------------

/**
 * An opened `.xlsx`: unzipped once, with its shared strings and sheet map
 * resolved, so individual sheets can be pulled without re-reading the archive.
 */
export interface Workbook {
  /**
   * The display names of every worksheet, in workbook (display) order. Empty
   * when the workbook/rels parts can't be read. Lets a caller discover sheets by
   * a naming convention — e.g. every `abundances - <field>` tab — before pulling
   * each with {@link sheet}.
   */
  sheetNames(): string[];
  /** Parse the workbook's FIRST worksheet (display order). */
  firstSheet(): ParsedSheet;
  /**
   * Parse the worksheet with the given display name (case-insensitive), or
   * `null` if the workbook has no such sheet. Use this to pull a specific tab
   * (e.g. one of the `abundances - <field>` sheets, by a name from
   * {@link sheetNames}).
   */
  sheet(name: string): ParsedSheet | null;
}

/**
 * Open an `.xlsx` for reading: unzip it once, resolve shared strings and the
 * sheet-name map, and return a {@link Workbook} whose `firstSheet()`/`sheet()`
 * parse individual tabs on demand. Prefer this over calling {@link parseXlsx}
 * twice when a page shows more than one sheet.
 *
 * @param bytes the raw `.xlsx` file contents (a ZIP archive).
 * @throws if `bytes` isn't a usable ZIP/workbook (so the caller shows an error).
 */
export function parseWorkbook(bytes: Uint8Array): Workbook {
  const entries = unzip(bytes);
  const shared = parseSharedStrings(entries);
  const sheets = listSheets(entries);

  const readPath = (path: string): ParsedSheet => {
    const part = entries.get(path);
    if (!part) throw new Error(`xlsx: worksheet part not found (${path})`);
    return parseSheetXml(utf8(part), shared);
  };

  return {
    sheetNames() {
      return sheets.map((s) => s.name);
    },
    firstSheet() {
      // Workbook order when known, else the conventional first-sheet path.
      return readPath(sheets[0]?.path ?? FALLBACK_SHEET_PATH);
    },
    sheet(name) {
      const match = sheets.find(
        (s) => s.name.toLowerCase() === name.toLowerCase(),
      );
      return match ? readPath(match.path) : null;
    },
  };
}

/**
 * Parse the first worksheet of an `.xlsx` into a {@link ParsedSheet} — a
 * shortcut for `parseWorkbook(bytes).firstSheet()`, kept for the single-sheet
 * callers. The first row is the header; data rows are normalized to the header
 * width. An empty sheet yields an empty header and no rows.
 *
 * @param bytes the raw `.xlsx` file contents (a ZIP archive).
 * @throws if `bytes` isn't a usable ZIP/workbook (so the caller shows an error).
 */
export function parseXlsx(bytes: Uint8Array): ParsedSheet {
  return parseWorkbook(bytes).firstSheet();
}
