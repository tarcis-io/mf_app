import Card from "@/components/card";
import { type ParsedSheet } from "@/lib/parse-xlsx";

/**
 * Result the detail page passes in: the parsed annotations sheet (the first tab
 * of the batch's `results.xlsx`), or an `error` flag when it couldn't be
 * loaded/read. A discriminated union so the card shows a clear error state
 * without the page having to throw (an annotations hiccup shouldn't take down
 * the whole detail page — the Batch and Files cards still render).
 */
export type AnnotationsResult = ParsedSheet | { error: true };

/**
 * The batch's annotations, rendered as a table of the first sheet of the
 * results workbook (`results.xlsx`). Columns are whatever that sheet's header
 * row declares (in sheet order), so the card adapts to the real schema without
 * hardcoding it. The table scrolls within a bounded, sticky-headed container so
 * a wide/long file can't blow out the page.
 *
 * Shown by the detail page only for a `processed` batch (the only state whose
 * annotations are ready). A load/parse failure shows an error line (the page
 * passes `{ error: true }` rather than throwing); a file with a header but no
 * data rows — or no columns at all — shows an empty-state line.
 */
export default function AnnotationsCard({
  result,
}: {
  result: AnnotationsResult;
}) {
  const failed = "error" in result;
  const header = failed ? [] : result.header;
  const rows = failed ? [] : result.rows;
  const hasTable = header.length > 0;

  return (
    <Card id="batch-annotations" title="Annotations" icon={<AnnotationsIcon />}>
      {failed ? (
        <p className="text-sm text-foreground/50">
          Couldn&apos;t load annotations right now.
        </p>
      ) : !hasTable ? (
        <p className="text-sm text-foreground/50">No annotations.</p>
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
            <p className="mt-3 text-sm text-foreground/50">
              No annotation rows.
            </p>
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

/**
 * An "@"-style glyph for the Annotations card title (annotations ≈ names/labels
 * attached to features). Decorative (the title names the card); inherits
 * `text-primary` via `currentColor`.
 */
function AnnotationsIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
    </svg>
  );
}
