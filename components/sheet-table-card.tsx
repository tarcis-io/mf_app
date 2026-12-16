import type { ReactNode } from "react";

import Card from "@/components/card";
import { type ParsedSheet } from "@/lib/parse-xlsx";

/**
 * Result a detail-page sheet card receives: a parsed worksheet of the batch's
 * `massflowai.xlsx`, or an `error` flag when it couldn't be loaded/read. A
 * discriminated union so the card shows a clear error state without the page
 * having to throw (one sheet failing shouldn't take down the detail page — the
 * other cards still render).
 */
export type SheetResult = ParsedSheet | { error: true };

interface SheetTableCardProps {
  /** Card heading id (unique on the page; the `<section>` is labelled by it). */
  id: string;
  /** Card heading text (e.g. "Annotations", "Abundances"). */
  title: string;
  /** Decorative heading icon (sized to fill the 16px box; inherits `text-primary`). */
  icon: ReactNode;
  /** The parsed sheet, or an error flag. */
  result: SheetResult;
  /** Body line when the sheet couldn't be loaded (e.g. "Couldn't load abundances right now."). */
  errorText: string;
  /** Body line when the sheet has no columns at all (e.g. "No abundances."). */
  emptyText: string;
  /** Note under a header-only table when there are no data rows (e.g. "No abundance rows."). */
  noRowsText: string;
}

/**
 * Shared presentation for a detail-page sheet card (Annotations, Abundances):
 * renders a worksheet of `massflowai.xlsx` as a table. Columns are whatever the
 * sheet's header row declares (in sheet order), so the card adapts to the real
 * schema without hardcoding it. The table scrolls within a bounded, sticky-headed
 * container so a wide/long file can't blow out the page.
 *
 * Each feature card wraps this with its own title, icon, and copy — the layout
 * and the error/empty/row-count logic live here once so the two cards can't
 * drift. A load/parse failure shows `errorText` (the page passes `{ error: true }`
 * rather than throwing); a file with a header but no data rows shows `noRowsText`;
 * no columns at all shows `emptyText`.
 */
export default function SheetTableCard({
  id,
  title,
  icon,
  result,
  errorText,
  emptyText,
  noRowsText,
}: SheetTableCardProps) {
  const failed = "error" in result;
  const header = failed ? [] : result.header;
  const rows = failed ? [] : result.rows;
  const hasTable = header.length > 0;

  return (
    <Card id={id} title={title} icon={icon}>
      {failed ? (
        <p className="text-sm text-foreground/50">{errorText}</p>
      ) : !hasTable ? (
        <p className="text-sm text-foreground/50">{emptyText}</p>
      ) : (
        <>
          <div className="overflow-auto rounded-lg border border-foreground/[.08]">
            {/* Bounded height + sticky header so a long/wide file scrolls inside
                the card instead of growing the page. */}
            <div className="max-h-96">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-foreground/[.08]">
                    {header.map((cell, i) => (
                      <th
                        key={i}
                        scope="col"
                        className="sticky top-0 z-10 whitespace-nowrap bg-background px-3 py-2 font-semibold text-foreground/80"
                      >
                        {cell}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, r) => (
                    <tr
                      key={r}
                      className="border-b border-foreground/[.06] last:border-0"
                    >
                      {row.map((cell, c) => (
                        <td
                          key={c}
                          className="whitespace-nowrap px-3 py-2 text-foreground/70"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {rows.length === 0 ? (
            <p className="mt-3 text-sm text-foreground/50">{noRowsText}</p>
          ) : (
            <p className="mt-3 text-xs text-foreground/40">
              {rows.length} {rows.length === 1 ? "row" : "rows"}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
