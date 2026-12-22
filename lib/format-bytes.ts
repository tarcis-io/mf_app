/**
 * Format a byte count as a short, human-readable size, e.g. `20 KiB`, `1.4 MiB`.
 * Used by the batch Files card for each stored file's size. Uses binary (IEC)
 * units (KiB/MiB/GiB/TiB, 1024-based) so the labels match the maths and the
 * upload cap ({@link MAX_BATCH_UPLOAD_LABEL}); a non-finite or negative input
 * renders as an em dash.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB", "TiB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // One decimal below 10 (e.g. 1.4 MiB), whole numbers above (e.g. 20 KiB).
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}
