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
