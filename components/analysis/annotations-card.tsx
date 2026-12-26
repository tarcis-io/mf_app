import SheetTableCard, {
  type SheetResult,
} from "@/components/analysis/sheet-table-card";

/**
 * Result the detail page passes in: the parsed annotations sheet (the
 * "Annotations" tab of the batch's `massflowai.xlsx`), or an `error` flag when it
 * couldn't be loaded/read. Re-exported shape of {@link SheetResult}.
 */
export type AnnotationsResult = SheetResult;

/**
 * The batch's annotations, rendered via the shared {@link SheetTableCard} — the
 * "Annotations" sheet of the results workbook (`massflowai.xlsx`). Shown by the
 * detail page only for a `processed` batch (the only state whose results are
 * ready). All table/empty/error behaviour lives in `SheetTableCard`; this just
 * supplies the title, icon, and annotation-specific copy.
 */
export default function AnnotationsCard({
  result,
}: {
  result: AnnotationsResult;
}) {
  return (
    <SheetTableCard
      id="batch-annotations"
      title="Annotations"
      icon={<AnnotationsIcon />}
      result={result}
      errorText="Couldn't load annotations right now."
      emptyText="No annotations."
      noRowsText="No annotation rows."
    />
  );
}

/** An "@"-style glyph for the Annotations card title (annotations ≈ names/labels attached to features). */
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
