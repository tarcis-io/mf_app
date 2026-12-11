/**
 * A tiny, dependency-free CSV parser for displaying a batch's annotations file.
 * The app has no CSV library and only this one call site, so a focused parser
 * beats pulling in a dependency.
 *
 * Follows the common CSV rules (RFC 4180): comma-separated fields; a field may
 * be wrapped in double quotes to contain commas, newlines, or quotes; a literal
 * quote inside a quoted field is written as two quotes (`""`). Both `\n` and
 * `\r\n` line endings are accepted. This is a *display* parser — it returns
 * everything as strings and never throws on odd input; it just does something
 * reasonable, because the file comes from mf_service, not user input to validate.
 */

/** A parsed CSV: the header row's cells, and a row-major grid of the data rows. */
export interface ParsedCsv {
  /** The first row, treated as column headers (empty array if the input is empty). */
  header: string[];
  /** The remaining rows, each already padded/truncated to `header.length` cells. */
  rows: string[][];
}

/**
 * Split CSV text into rows of string cells, honoring quoted fields. Returns a
 * flat list of rows (each a list of cells); callers decide which row is the
 * header. A trailing newline doesn't produce a spurious empty final row.
 */
function splitRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let sawAnyChar = false;

  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    sawAnyChar = true;

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          // Escaped quote ("") → one literal quote; skip the second.
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    switch (char) {
      case '"':
        inQuotes = true;
        break;
      case ",":
        pushField();
        break;
      case "\r":
        // A CRLF pair ends the row once; a lone CR also ends it. Swallow the LF.
        pushRow();
        if (text[i + 1] === "\n") i++;
        break;
      case "\n":
        pushRow();
        break;
      default:
        field += char;
    }
  }

  // Flush the final field/row unless the input ended exactly on a row break
  // (so a trailing newline doesn't add an empty row). If any character at all
  // was seen since the last break, there's a final row to emit.
  if (field !== "" || row.length > 0 || (sawAnyChar && rows.length === 0)) {
    pushRow();
  }

  return rows;
}

/**
 * Parse CSV `text` into a {@link ParsedCsv}. The first non-discarded row is the
 * header; every data row is normalized to exactly `header.length` cells (missing
 * trailing cells become `""`, extra cells are dropped) so the table renders a
 * clean grid. Empty or whitespace-only input yields an empty header and no rows.
 */
export function parseCsv(text: string): ParsedCsv {
  // Strip a leading UTF-8 BOM (U+FEFF) if present, so it isn't glued to the
  // first header cell. Files exported from Excel and some mzmine/GNPS tooling
  // begin with one; without this the first column header would carry an
  // invisible leading character (and a header-name lookup would miss it).
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  if (input.trim() === "") {
    return { header: [], rows: [] };
  }

  const allRows = splitRows(input);
  if (allRows.length === 0) {
    return { header: [], rows: [] };
  }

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
