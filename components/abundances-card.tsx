import SheetTableCard, {
  type SheetResult,
} from "@/components/sheet-table-card";

/**
 * Result the detail page passes in: the parsed abundances sheet (the
 * "Abundances" tab of the batch's `massflowai.xlsx`), or an `error` flag when it
 * couldn't be loaded/read. Re-exported shape of {@link SheetResult}.
 */
export type AbundancesResult = SheetResult;

/**
 * The batch's abundances, rendered via the shared {@link SheetTableCard} — the
 * "Abundances" sheet of the results workbook (`massflowai.xlsx`), the per-feature
 * quantitative values across samples. Shown by the detail page only for a
 * `processed` batch, after the Annotations card. All table/empty/error behaviour
 * lives in `SheetTableCard`; this just supplies the title, icon, and copy.
 */
export default function AbundancesCard({
  result,
}: {
  result: AbundancesResult;
}) {
  return (
    <SheetTableCard
      id="batch-abundances"
      title="Abundances"
      icon={<AbundancesIcon />}
      result={result}
      errorText="Couldn't load abundances right now."
      emptyText="No abundances."
      noRowsText="No abundance rows."
    />
  );
}

/** A bar-chart glyph for the Abundances card title (abundances ≈ quantities per feature). */
function AbundancesIcon() {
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
      {/* Baseline + three bars of increasing height. */}
      <path d="M3 21h18" />
      <rect x="5" y="13" width="3.5" height="5" rx="0.5" />
      <rect x="10.25" y="9" width="3.5" height="9" rx="0.5" />
      <rect x="15.5" y="5" width="3.5" height="13" rx="0.5" />
    </svg>
  );
}
