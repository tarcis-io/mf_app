/**
 * The "batches" glyph (stacked layers), shared by the drawer's Batches link and
 * the home card title so they stay identical. Decorative (`aria-hidden`) — it
 * always sits beside a label. Size/color from `className` (default `h-5 w-5`);
 * stroke follows `currentColor`.
 */
export default function BatchesIcon({
  className = "h-5 w-5 shrink-0",
}: {
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12 3 3 7.5l9 4.5 9-4.5L12 3Z" />
      <path d="m3 12 9 4.5L21 12" />
      <path d="m3 16.5 9 4.5 9-4.5" />
    </svg>
  );
}
