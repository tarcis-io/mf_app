/**
 * Funnel glyph for the filter controls (the per-column buttons in `SheetTable`
 * and the card-level button in `SheetTableView`). Outlined by default, filled
 * when a filter is active. Decorative (`aria-hidden`); size via `className`.
 */
export default function FunnelIcon({
  filled = false,
  className = "h-4 w-4",
}: {
  filled?: boolean;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
    </svg>
  );
}
