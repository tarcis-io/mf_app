"use client";

import { useRef, useState } from "react";

import { SECONDARY_SURFACE } from "@/components/button-styles";
import DownloadIcon from "@/components/download-icon";

/**
 * "Download all" button for the batch Files card.
 *
 * A plain `<a download>` link gives no completion signal, so while a slow
 * archive builds the user gets no feedback and every extra click starts another
 * download (the bug this fixes). This fetches the archive itself, so it can
 * disable and show a spinner for the duration of the request, then hand the
 * result to the browser as a download.
 *
 * Trade-off: the archive is buffered in memory so we know when the request
 * finishes — the price of real feedback (a native link streams to disk but
 * reports nothing back). Fine for result archives; revisit if batches can carry
 * very large inputs.
 */
export default function DownloadAllButton({ href }: { href: string }) {
  const [loading, setLoading] = useState(false);
  // A ref as well as the `disabled` attribute: a second activation in the same
  // tick — before React re-renders the now-disabled button — still can't start a
  // second request.
  const inFlight = useRef(false);

  const handleDownload = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const response = await fetch(href);
      if (!response.ok) {
        throw new Error(`archive download failed: ${response.status}`);
      }
      const blob = await response.blob();
      const filename =
        filenameFromContentDisposition(
          response.headers.get("content-disposition"),
        ) ?? "batch-files.zip";
      saveBlob(blob, filename);
    } catch (error) {
      // Re-enabling the button (below) is the user-facing recovery; log for
      // diagnosis.
      console.error("DownloadAllButton: failed to download archive", error);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={loading}
      aria-busy={loading}
      className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none ${SECONDARY_SURFACE}`}
    >
      {loading ? <Spinner /> : <DownloadIcon />}
      {loading ? "Downloading…" : "Download all"}
    </button>
  );
}

/** Parse the download filename from a `Content-Disposition` header, if present. */
function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;
  // RFC 5987 `filename*=UTF-8''…` wins over a plain `filename=` when both exist.
  const encoded = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // Malformed encoding — fall back to the plain form below.
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() ?? null;
}

/** Hand a blob to the browser as a download via a temporary object URL + anchor. */
function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke after the click has been handled so the download isn't cut short.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** A spinning arc shown while the archive request is in flight. */
function Spinner() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className="h-4 w-4 animate-spin motion-reduce:animate-none"
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}
