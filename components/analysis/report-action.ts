/**
 * The shape the report dialog hands to {@link generateReport}: the batch id plus,
 * for each chosen sheet, whether to use its filtered view and which columns to
 * include. Kept in one place so the dialog and the (future) real export agree on
 * it.
 */
export interface ReportConfig {
  batchId: string;
  sections: {
    section: string;
    filtered: boolean;
    columns: string[];
  }[];
}

/**
 * Generate — and, later, download — a report from the chosen configuration.
 *
 * Not wired to the backend yet: it just logs the chosen shape so the selection
 * UI can be exercised end to end. The real export (build the sheets, then hand
 * the file to the browser the way `DownloadAllButton` does) slots in here behind
 * the same async boundary, so the dialog's loading / disabled-inputs / pinned
 * behaviour already works unchanged once it lands.
 *
 * Returns a promise so the dialog can drive its in-flight UI off it via
 * `useDialogAction`; today it resolves as soon as it has logged.
 */
export async function generateReport(config: ReportConfig): Promise<void> {
  // TODO: build and download the real report; for now just surface the config.
  console.log("Generate report", config);
}
