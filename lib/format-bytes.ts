/**
 * Format a byte count as a short, human-readable size, e.g. `20 KB`, `1.4 MB`.
 * Used by the batch Files card for each stored file's size. Uses 1024-based
 * units (KB/MB/GB/TB); a non-finite or negative input renders as an em dash.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // One decimal below 10 (e.g. 1.4 MB), whole numbers above (e.g. 20 KB).
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}
