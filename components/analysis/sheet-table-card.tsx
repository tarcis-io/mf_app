import type { ReactNode } from "react";

import Card from "@/components/ui/card";
import SheetTableView from "@/components/analysis/sheet-table-view";
import { type ParsedSheet } from "@/lib/analysis/parse-xlsx";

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
  /**
   * Optional controls rendered at the top of the card body, above the table and
   * also above the empty/error text (so it stays put across states) — e.g. the
   * Abundances card's per-field tab strip.
   */
  toolbar?: ReactNode;
}

/**
 * Shared presentation for a detail-page sheet card (Annotations, Abundances):
 * renders a worksheet of `massflowai.xlsx` as a table. Columns are whatever the
 * sheet's header row declares (in sheet order), so the card adapts to the real
 * schema without hardcoding it. The interactive table — scrolling, sticky
 * header, per-column filters, and any card-level filters — lives in the
 * `SheetTableView` client island; this server component renders only the error
 * and empty states (which need no interactivity).
 *
 * Each feature card wraps this with its own title, icon, and copy — the layout
 * and the error/empty logic live here once so the two cards can't drift. A
 * load/parse failure shows `errorText` (the page passes `{ error: true }` rather
 * than throwing); a file with a header but no data rows shows `noRowsText`; no
 * columns at all shows `emptyText`.
 */
export default function SheetTableCard({
  id,
  title,
  icon,
  result,
  errorText,
  emptyText,
  noRowsText,
  toolbar,
}: SheetTableCardProps) {
  const failed = "error" in result;
  const header = failed ? [] : result.header;
  const rows = failed ? [] : result.rows;
  const hasTable = header.length > 0;

  if (failed || !hasTable) {
    return (
      <Card id={id} title={title} icon={icon}>
        {toolbar}
        <p className="text-sm text-foreground/50">
          {failed ? errorText : emptyText}
        </p>
      </Card>
    );
  }

  return (
    <SheetTableView
      id={id}
      title={title}
      icon={icon}
      header={header}
      rows={rows}
      noRowsText={noRowsText}
      toolbar={toolbar}
    />
  );
}
