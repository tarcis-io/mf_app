/**
 * Download (tray + down arrow) glyph, shared by the batch Files card's per-file
 * links and the "Download all" button. Decorative (`aria-hidden`); size via
 * `className` (default `h-4 w-4`), color follows `currentColor`.
 */
export default function DownloadIcon({
  className = "h-4 w-4",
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 10l5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  );
}
