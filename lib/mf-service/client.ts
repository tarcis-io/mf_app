/**
 * The shared request scaffold for every mf_service call: resolve the base URL,
 * attach the service auth (`authHeaders`) and the per-user `X-User-Id`, send
 * uncached, and cap with a timeout unless opted out. The endpoint groups
 * (`batches`, `files`, `version`) build on `mfFetch` and keep their own
 * status/body handling. Server-only (it reads `MF_SERVICE_URL`).
 */

import { authHeaders, REQUEST_TIMEOUT_MS } from "./auth-token";

/** Resolve the configured `mf_service` base URL, or throw if it's unset. */
export function baseUrl(): string {
  const url = process.env.MF_SERVICE_URL;
  if (!url || url.trim() === "") {
    throw new Error(
      "MF_SERVICE_URL is not set; cannot reach mf_service. " +
        "Set it to the service base URL (see .env.example / DEPLOYMENT.md).",
    );
  }
  // Trim trailing slash(es) so `${base}/batches` never doubles up.
  return url.trim().replace(/\/+$/, "");
}

/** The `Accept` header every JSON endpoint sends (not the binary downloads). */
export const ACCEPT_JSON: Record<string, string> = { Accept: "application/json" };

/** Per-call options for {@link mfFetch}; see each field. */
interface MfFetchOptions {
  /**
   * Sent as the `X-User-Id` header when set. Omitted for the non-per-user call
   * (`getServiceInfo`); mf_service returns `422` if a batch endpoint lacks it.
   */
  userId?: string;
  /** HTTP method. Omitted (so `fetch` defaults to GET) when not set. */
  method?: string;
  /** Request body — `FormData` for the upload, a JSON string for rename. */
  body?: BodyInit;
  /**
   * Extra request headers, merged after `authHeaders` and `X-User-Id` — e.g.
   * {@link ACCEPT_JSON}, the results workbook's binary `Accept`, or rename's
   * `Content-Type`. The upload deliberately omits `Content-Type` so the runtime
   * derives the multipart boundary itself.
   */
  headers?: Record<string, string>;
  /**
   * Cap the request at {@link REQUEST_TIMEOUT_MS} (the default). Pass `false` for
   * the large upload/download bodies, where a 5s cap would abort a legitimately
   * long transfer mid-stream.
   */
  timeout?: boolean;
}

/**
 * The one place the shared mf_service request scaffold lives: resolve the base
 * URL ({@link baseUrl}), attach the service auth ({@link authHeaders}) and the
 * per-user `X-User-Id`, send uncached (`cache: "no-store"`), and cap with
 * {@link REQUEST_TIMEOUT_MS} unless opted out. Returns the raw {@link Response};
 * each caller keeps its own status handling (which codes map to typed errors,
 * body-shape guards) — that's where the real per-endpoint divergence is, so it
 * stays explicit.
 *
 * `baseUrl()` runs first and throws synchronously on a missing URL, so a caller
 * never issues a request without one (and, on the production path, never mints a
 * token for a request it couldn't send).
 */
export async function mfFetch(
  path: string,
  { userId, method, body, headers, timeout = true }: MfFetchOptions = {},
): Promise<Response> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  return fetch(`${base}${path}`, {
    ...(method !== undefined ? { method } : {}),
    headers: {
      ...auth,
      ...(userId !== undefined ? { "X-User-Id": userId } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body } : {}),
    cache: "no-store",
    ...(timeout ? { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } : {}),
  });
}
