/**
 * Browser-side helper to PUT one file's bytes directly to a signed Cloud Storage
 * URL — step 2 of the batch create flow (see `@/lib/mf-service`). The bytes go
 * straight from the browser to Cloud Storage, never through mf_app or mf_service.
 *
 * Uses `XMLHttpRequest`, not `fetch`, for one reason: upload progress. `fetch`
 * still can't report request-body upload progress in browsers, and the dialog
 * shows a live per-file percentage, so XHR's `upload.onprogress` is the only way.
 * The browser CSP must allow the Storage origin in `connect-src` (see
 * `@/lib/content-security-policy`).
 */

/** Progress of an in-flight upload. `total` is 0 when the browser can't size it (then `fraction` stays 0). */
export interface UploadProgress {
  loaded: number;
  total: number;
  /** `loaded / total`, clamped to 0–1; 0 while the total is unknown. */
  fraction: number;
}

export interface UploadOptions {
  /** Called as bytes go out, for the progress bar. */
  onProgress?: (progress: UploadProgress) => void;
  /** Aborts the upload when it fires (the dialog wires this to cancel/close). */
  signal?: AbortSignal;
}

/**
 * PUT `file` to `url` (a signed Cloud Storage upload URL). Resolves when Storage
 * returns a 2xx; rejects on a non-2xx, a network error, or an abort. The signed
 * URL already authorizes exactly this one object, so no auth header is sent — and
 * deliberately no `Content-Type` beyond the file's own, to match how the URL was
 * signed (Storage rejects a PUT whose headers don't match the signature).
 */
export function uploadToSignedUrl(
  url: string,
  file: File,
  { onProgress, signal }: UploadOptions = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Reject immediately if already aborted, before opening the request.
    if (signal?.aborted) {
      reject(new DOMException("Upload aborted.", "AbortError"));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);

    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort);
    // Drop the listener however the request ends, so an aborted upload's signal
    // doesn't keep a reference to this XHR.
    const cleanup = () => signal?.removeEventListener("abort", onAbort);

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable ? event.total : 0;
        onProgress({
          loaded: event.loaded,
          total,
          fraction: total > 0 ? Math.min(1, event.loaded / total) : 0,
        });
      };
    }

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(
          new Error(
            `upload failed: ${xhr.status} ${xhr.statusText} (${file.name})`,
          ),
        );
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new Error(`upload failed: network error (${file.name})`));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Upload aborted.", "AbortError"));
    };

    xhr.send(file);
  });
}
