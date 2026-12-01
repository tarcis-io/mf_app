/**
 * Format a batch's `created` timestamp for display, shared by every view that
 * shows it (the `/batches` list and the batch detail page) so the rendering
 * can't drift between them.
 *
 * Formatted on the server with a fixed locale + UTC so the string is identical
 * on prerender and hydration — a browser-formatted date can differ by
 * locale/timezone and trip a hydration warning. Deterministic:
 * `2026-01-15T09:30:00Z` → `15 Jan 2026`. An unparseable value falls back to the
 * raw string rather than rendering "Invalid Date".
 */
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Format an ISO timestamp as e.g. `15 Jan 2026`, or echo it back if unparseable. */
export function formatBatchDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_FORMAT.format(date);
}
