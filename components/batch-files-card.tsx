import Card from "@/components/card";
import { type BatchFile } from "@/lib/mf-service";

/**
 * Result the detail page passes in: the batch's files, or an `error` flag when
 * they couldn't be loaded. A discriminated union so the card renders a clear
 * error state without the page having to throw (a files-load hiccup shouldn't
 * take down the whole detail page — the Batch card still renders).
 */
export type BatchFilesResult = { files: BatchFile[] } | { error: true };

/** Format a byte count as a short human-readable size, e.g. `20 KB`, `1.4 MB`. */
function formatBytes(bytes: number): string {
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

/**
 * The batch's stored files: one row per file (name + size + a Download button),
 * with a "Download all" (zip) in the footer when there's at least one file.
 *
 * Downloads go through mf_app's own proxy routes (`/api/batches/[id]/files/...`),
 * which attach the server-only auth — so these are plain links with `download`.
 * A still-uploading or errored batch may list fewer than five files; zero files
 * shows "No files yet", and a load failure shows an error line (the page passes
 * a `{ error: true }` result rather than throwing).
 */
export default function BatchFilesCard({
  batchId,
  result,
}: {
  batchId: string;
  result: BatchFilesResult;
}) {
  const encodedId = encodeURIComponent(batchId);
  const files = "error" in result ? [] : result.files;
  const hasFiles = files.length > 0;

  return (
    <Card
      id="batch-files"
      title="Files"
      icon={<FilesIcon />}
      footer={
        hasFiles ? (
          <div className="mt-6 flex justify-end">
            <a
              href={`/api/batches/${encodedId}/files/archive`}
              download
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-foreground/15 px-3 text-sm font-medium text-foreground/80 outline-none transition-colors hover:border-foreground/25 hover:bg-foreground/[.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
            >
              <DownloadIcon />
              Download all
            </a>
          </div>
        ) : undefined
      }
    >
      {"error" in result ? (
        <p className="text-sm text-foreground/50">
          Couldn&apos;t load files right now.
        </p>
      ) : !hasFiles ? (
        <p className="text-sm text-foreground/50">No files yet.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-foreground/[.08]">
          {files.map((file) => (
            <li
              key={file.filename}
              className="flex items-center justify-between gap-3 py-3"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium text-foreground">
                  {file.filename}
                </span>
                <span className="text-xs text-foreground/50">
                  {formatBytes(file.size)}
                </span>
              </div>
              <a
                href={`/api/batches/${encodedId}/files/${encodeURIComponent(file.filename)}`}
                download
                aria-label={`Download ${file.filename}`}
                title={`Download ${file.filename}`}
                className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground/50 outline-none transition-colors hover:bg-foreground/[.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
              >
                <DownloadIcon />
              </a>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Stacked-documents glyph for the Files card title. Decorative (the title names the card). */
function FilesIcon() {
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
      <path d="M15 2H6a2 2 0 0 0-2 2v12" />
      <path d="M8 6h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V8a2 2 0 0 1 1-1Z" />
    </svg>
  );
}

/** Download (tray + down arrow) glyph for the download buttons. Decorative. */
function DownloadIcon() {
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
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 10l5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  );
}
