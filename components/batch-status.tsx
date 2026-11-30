import type { BatchStatus } from "@/lib/mf-service";

/**
 * Shared presentation for a batch's {@link BatchStatus}: label, indicator color,
 * and the `StatusBadge` pill. One source of truth so the home card's dots and
 * the list's badges stay identical — a new status won't compile until given a
 * label and a color here.
 */

/** Human-readable label per status (exhaustive — a new status won't compile until labelled). */
export const STATUS_LABELS: Record<BatchStatus, string> = {
  creating: "Creating",
  created: "Created",
  processing: "Processing",
  processed: "Processed",
  error: "Error",
};

/**
 * Indicator color per status, traffic-light style: pre-processing is neutral/cool
 * (slate → blue), active work amber, success green, failure red. Hex (not
 * Tailwind classes), applied inline — one-off indicator colors, not theme tokens.
 * Used as the home card's dot and as the seed `StatusBadge` tints from.
 */
export const STATUS_COLORS: Record<BatchStatus, string> = {
  creating: "#94a3b8", // slate
  created: "#3b82f6", // blue
  processing: "#f59e0b", // amber
  processed: "#22c55e", // green
  error: "#ef4444", // red
};

/**
 * A small status pill: the label on a faint tint of its indicator color.
 * Background and text are `color-mix`ed from the one `STATUS_COLORS` hex against
 * the theme tokens (not hardcoded black/white) — a wash over `--background`, the
 * hue pulled toward `--foreground` — so it stays legible in dark mode instead of
 * near-black text on a dark surface. Status is conveyed by the label text, never
 * color alone, so no ARIA role is needed.
 */
export function StatusBadge({ status }: { status: BatchStatus }) {
  const color = STATUS_COLORS[status];
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{
        backgroundColor: `color-mix(in srgb, ${color} 16%, var(--background))`,
        color: `color-mix(in srgb, ${color} 55%, var(--foreground))`,
      }}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
