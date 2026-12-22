import { BatchNotFoundError } from "@/lib/mf-service";

/**
 * Run a download Route Handler's shared body: fetch the upstream file/zip from
 * mf_service and stream it back, mapping the two failure modes the same way for
 * both routes — a thrown {@link BatchNotFoundError} (batch absent) to `404`, any
 * other error to a logged `502`. The caller does its own session check first and
 * passes a `fetchUpstream` already bound to the user id, so this helper stays out
 * of `@/auth` (keeping the module importable — and `streamDownload` unit-testable
 * — without triggering auth's env validation).
 *
 * @param fetchUpstream fetches the raw mf_service download Response (e.g. `() =>
 *   fetchBatchFile(userId, id, filename)`).
 * @param label short caller name for the error log (e.g. `"GET batch file"`).
 */
export async function handleDownload(
  fetchUpstream: () => Promise<Response>,
  label: string,
): Promise<Response> {
  try {
    return streamDownload(await fetchUpstream());
  } catch (error) {
    // Defensive: today's fetchers (`fetchBatchFile`/`fetchBatchArchive`) surface
    // a missing batch as a 404 *Response* that `streamDownload` maps — they don't
    // throw `BatchNotFoundError` — so this branch covers only a future fetcher
    // that does throw it.
    if (error instanceof BatchNotFoundError) {
      return new Response("Not found", { status: 404 });
    }
    console.error(`${label}: download failed`, error);
    return new Response("Download failed", { status: 502 });
  }
}

/**
 * Turn an mf_service download {@link Response} into a browser-facing one for the
 * download Route Handlers (`app/api/batches/[id]/files/...`). Streams the body
 * through and forwards the headers that make a browser download work, so the
 * file never has to transit through application memory as a buffer.
 *
 * mf_service's raw fetch resolves even on a non-2xx (unlike the JSON helpers,
 * which map 404 to an error), so a missing file (`404`) or any other failure is
 * handled here: the status is passed through for `404`, else surfaced as `502`.
 */
export function streamDownload(upstream: Response): Response {
  if (!upstream.ok) {
    if (upstream.status === 404) {
      return new Response("Not found", { status: 404 });
    }
    return new Response("Download failed", { status: 502 });
  }

  // Forward only the headers a download needs. `Content-Disposition` carries the
  // attachment filename mf_service set; `Content-Type` its media type; the length
  // when known. Other upstream headers (auth, internal) are intentionally dropped.
  const headers = new Headers();
  for (const name of ["content-type", "content-disposition", "content-length"]) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }

  return new Response(upstream.body, { status: 200, headers });
}
