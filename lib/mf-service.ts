/**
 * Server-side client for `mf_service`, the FastAPI batch backend (see its README
 * for the full API contract). Server-only — it reads `MF_SERVICE_URL` and sends
 * the per-user header, so importing it into a Client Component would leak both
 * to the browser. `mf_service` has no counts endpoint, so callers derive totals
 * from `listBatches` + `summarizeBatches`.
 *
 * Auth carries two independent identities (see {@link authHeaders}): `X-User-Id`
 * identifies the end user to mf_service's logic, while a Google-signed OIDC token
 * authenticates *this service* to Cloud Run. The OIDC token is minted from the
 * metadata server in production only; local dev talks to an unauthenticated
 * mf_service, so no Google credentials are needed.
 *
 * Conventions shared by every call (stated once here):
 *   - `X-User-Id` is the caller's Google `sub` (`session.user.id`; see `@/auth`,
 *     which pins it to a stable id so batches survive re-login), scoping each
 *     batch to its owner. Sent on batch endpoints; omitted from `getServiceInfo`.
 *     mf_service returns `422` if a batch call omits it.
 *   - Uncached (`cache: "no-store"`) and capped at {@link REQUEST_TIMEOUT_MS} so
 *     a hung backend can't stall the render.
 *   - Throws on missing base URL / timeout / non-2xx; callers render their error
 *     state. Some statuses map to typed errors ({@link DuplicateBatchNameError},
 *     {@link BatchNotFoundError}).
 *   - Server→server, so the browser CSP `connect-src` doesn't govern them.
 */

import { connection } from "next/server";

/**
 * Batch lifecycle states, from mf_service's `BatchStatus` enum, in lifecycle
 * order: upload (`creating` → `created`), processing (`processing` →
 * `processed`), then the terminal `error`. UI iterates this, so display order
 * follows the lifecycle.
 */
export const BATCH_STATUSES = [
  "creating",
  "created",
  "processing",
  "processed",
  "error",
] as const;

export type BatchStatus = (typeof BATCH_STATUSES)[number];

/**
 * A batch as returned by `GET /batches` (mf_service's `BatchResponse`). Only
 * the fields this app uses are typed; `error_message` is set only when
 * `status` is `"error"`.
 */
export interface Batch {
  id: string;
  user_id: string;
  name: string;
  created: string;
  status: BatchStatus;
  error_message: string | null;
}

/** A total plus a per-status count covering every `BatchStatus`. */
export interface BatchSummary {
  total: number;
  counts: Record<BatchStatus, number>;
}

/**
 * Maximum length (characters) the UI and Server Actions accept for a batch name.
 * This is a frontend defense-in-depth guard that fails fast with a friendly
 * message instead of a 4xx round-trip — mf_service remains the authority on what
 * it stores, so keep this at or below any limit it enforces. Shared so the
 * dialog inputs (`maxLength`) and the actions' validation agree on one number.
 */
export const MAX_BATCH_NAME_LENGTH = 100;

/**
 * Maximum combined size (bytes) of a new batch's five files. They post in ONE
 * Server Action body; Next buffers it in memory and, once it exceeds
 * `bodySizeLimit` (`next.config.ts`), rejects it with a generic 500 before our
 * action runs. This guard sits below that cap so an oversized upload fails fast
 * with a friendly message instead. Shared by the dialog's pre-submit check and
 * `createBatchAction`. Raising it far needs a streaming upload, not just a
 * bigger number (the body is memory-buffered).
 */
export const MAX_BATCH_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MiB

/** Human-readable {@link MAX_BATCH_UPLOAD_BYTES} for user-facing messages. */
export const MAX_BATCH_UPLOAD_LABEL = "100 MB";

/**
 * Narrow a parsed JSON value to a {@link Batch} by shape — an object with the
 * `id` and `status` the app reads — enough to tell a real `BatchResponse` from a
 * misconfigured proxy's HTML. `status` isn't constrained to a known
 * `BatchStatus` (the service owns that enum; `summarizeBatches` tolerates
 * unknowns), so this guards shape, not vocabulary.
 */
function isBatch(value: unknown): value is Batch {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).id === "string" &&
    typeof (value as Record<string, unknown>).status === "string"
  );
}

/**
 * Parse a single-batch response body, throwing a clear error if it isn't a batch
 * object. Shared by {@link createBatch}/{@link renameBatch} so an unexpected 2xx
 * body (e.g. proxy HTML) fails diagnosably rather than as a bare `SyntaxError`
 * or a silent cast.
 */
async function parseBatchResponse(
  response: Response,
  context: string,
): Promise<Batch> {
  const body: unknown = await response.json();
  if (!isBatch(body)) {
    throw new Error(`${context} returned an unexpected body (not a batch object)`);
  }
  return body;
}

/**
 * How long (ms) to wait for mf_service before aborting — without it a hung
 * backend would stall the render until the platform's own timeout. On abort the
 * fetch rejects with a `TimeoutError`, handled like any other failure.
 */
const REQUEST_TIMEOUT_MS = 5000;

/** Resolve the configured `mf_service` base URL, or throw if it's unset. */
function baseUrl(): string {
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

/** Gate token minting to production (the Docker image sets `NODE_ENV`; see env.ts). */
function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Cloud Run metadata endpoint that mints an OIDC token for the attached service
 * account. `?audience=` sets `aud`; `format=full` adds the SA email/project
 * claims. The `Metadata-Flavor: Google` header is mandatory (an SSRF guard — the
 * server rejects requests without it). Reachable only on Google compute, which
 * is why minting is prod-only; a plain fetch keeps this dependency-free.
 */
const METADATA_IDENTITY_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity";
const METADATA_HEADER = { "Metadata-Flavor": "Google" } as const;

/** Refresh this long before a token's real `exp` so it never races the clock (~1h tokens). */
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

/** Conservative cache lifetime used only when a token's `exp` can't be parsed. */
const TOKEN_FALLBACK_TTL_MS = 10 * 60 * 1000;

/** A cached token and the epoch-ms moment it should be refreshed at. */
interface CachedToken {
  token: string;
  /** The real `exp` minus {@link TOKEN_REFRESH_SKEW_MS}. */
  refreshAt: number;
}

/** Per-audience token cache, so we don't hit the metadata server every request. */
const tokenCache = new Map<string, CachedToken>();

/** In-flight fetches per audience, so concurrent misses share one request. */
const inFlight = new Map<string, Promise<string>>();

/**
 * Read a JWT's `exp` (unverified — it came straight from the metadata server) to
 * compute the refresh deadline in epoch ms, or `null` if it isn't a parseable
 * JWT with a numeric `exp`.
 */
function refreshDeadlineFromToken(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    // Base64url → JSON (restore url-safe chars for `atob`).
    const payloadJson = atob(parts[1]!.replace(/-/g, "+").replace(/_/g, "/"));
    const payload: unknown = JSON.parse(payloadJson);
    const exp =
      typeof payload === "object" &&
      payload !== null &&
      typeof (payload as { exp?: unknown }).exp === "number"
        ? (payload as { exp: number }).exp
        : null;
    if (exp === null) return null;
    return exp * 1000 - TOKEN_REFRESH_SKEW_MS;
  } catch {
    return null;
  }
}

/**
 * Fetch a fresh ID token for `audience` from the metadata server, capped at
 * `REQUEST_TIMEOUT_MS`. Throws on a non-2xx response or an empty body.
 */
async function fetchIdTokenFromMetadata(audience: string): Promise<string> {
  const url = `${METADATA_IDENTITY_URL}?audience=${encodeURIComponent(
    audience,
  )}&format=full`;

  const response = await fetch(url, {
    headers: METADATA_HEADER,
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `metadata server returned ${response.status} ${response.statusText}`,
    );
  }

  const token = (await response.text()).trim();
  if (token === "") {
    throw new Error("metadata server returned an empty token");
  }
  return token;
}

/**
 * Return a valid ID token for `audience`, from cache when fresh, otherwise
 * fetched from the metadata server and cached until shortly before it expires.
 * Concurrent misses share one in-flight request.
 */
async function getIdToken(audience: string): Promise<string> {
  const cached = tokenCache.get(audience);
  if (cached && Date.now() < cached.refreshAt) {
    return cached.token;
  }

  const existing = inFlight.get(audience);
  if (existing) return existing;

  const request = (async () => {
    try {
      const token = await fetchIdTokenFromMetadata(audience);
      const refreshAt =
        refreshDeadlineFromToken(token) ?? Date.now() + TOKEN_FALLBACK_TTL_MS;
      tokenCache.set(audience, { token, refreshAt });
      return token;
    } finally {
      inFlight.delete(audience);
    }
  })();
  inFlight.set(audience, request);
  return request;
}

/**
 * Auth headers for an mf_service call. Outside production: `{}` (local
 * mf_service is unauthenticated). In production: a Bearer header with a
 * Google-signed OIDC token for `audience` (the base URL Cloud Run validates).
 * Fails loudly if the token can't be obtained — better than sending a request
 * Cloud Run would 401 anyway — with the error wrapped for diagnosability.
 *
 * @param audience OIDC audience — the resolved mf_service base URL ({@link baseUrl}).
 */
async function authHeaders(audience: string): Promise<Record<string, string>> {
  if (!isProduction()) return {};

  // The token cache reads the wall clock (`Date.now()`, to expire ~1h OIDC
  // tokens). Under Cache Components that's an "unstable value" and throws during
  // a prerender (`Date.now() while prerendering`, digest HANGING_PROMISE_REJECTION
  // — seen on `/about`'s `getServiceInfo`). `connection()` marks this work as
  // request-time: it stalls the prerender cleanly here (the caller's Suspense
  // fallback shows, then the real value streams in) and allows the clock read at
  // request time. Only on the production path — the one that mints tokens — so
  // local dev is unaffected. Every caller runs in a request scope (Server
  // Component/Action/Route Handler), where `connection()` is valid.
  await connection();

  try {
    const token = await getIdToken(audience);
    return { Authorization: `Bearer ${token}` };
  } catch (error) {
    throw new Error(
      `Failed to obtain a Google ID token for mf_service (audience ${audience}). ` +
        `On Cloud Run, ensure the service runs with a service account that has ` +
        `the Cloud Run Invoker role on mf_service, and that the metadata server ` +
        `is reachable (see DEPLOYMENT.md).`,
      { cause: error },
    );
  }
}

/**
 * List the batches owned by `userId`, newest first, via
 * `GET {MF_SERVICE_URL}/batches`. (See the shared call conventions at the top of
 * this module.) Additionally throws if the body isn't a JSON array of batch
 * objects.
 */
export async function listBatches(userId: string): Promise<Batch[]> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/batches`, {
    headers: {
      ...auth,
      "X-User-Id": userId,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `mf_service GET /batches failed: ${response.status} ${response.statusText}`,
    );
  }

  // Guard the body shape so a 2xx that isn't a batch array (e.g. proxy HTML, or
  // an error-envelope list) fails diagnosably instead of flowing through to
  // `summarizeBatches` as if it were batches.
  const body: unknown = await response.json();
  if (!Array.isArray(body)) {
    throw new Error(
      `mf_service GET /batches returned a non-array body (got ${typeof body})`,
    );
  }
  // Throw (not filter) on a wrong element so it's a failure, not a silent undercount.
  if (!body.every(isBatch)) {
    throw new Error(
      "mf_service GET /batches returned an array with a non-batch element",
    );
  }

  return body;
}

/**
 * Fetch one batch owned by `userId` via `GET {MF_SERVICE_URL}/batches/{id}`.
 * Throws {@link BatchNotFoundError} on `404` — the batch is absent or owned by
 * someone else (mf_service scopes by `(user_id, id)`, so another user's batch
 * reads as absent). (See the shared call conventions at the top of this module.)
 */
export async function getBatch(userId: string, id: string): Promise<Batch> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/batches/${encodeURIComponent(id)}`, {
    headers: {
      ...auth,
      "X-User-Id": userId,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service GET /batches/${id} failed: ${response.status} ${response.statusText}`,
    );
  }

  return parseBatchResponse(response, `mf_service GET /batches/${id}`);
}

/**
 * A stored file of a batch, as returned by `GET /batches/{id}/files` (mf_service's
 * file-listing response). Only the fields the app shows are typed.
 */
export interface BatchFile {
  filename: string;
  size: number;
  content_type: string;
  updated: string;
}

/** Narrow a parsed JSON value to a {@link BatchFile} by shape (`filename` + numeric `size`). */
function isBatchFile(value: unknown): value is BatchFile {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).filename === "string" &&
    typeof (value as Record<string, unknown>).size === "number"
  );
}

/**
 * List the stored files of a batch via `GET {MF_SERVICE_URL}/batches/{id}/files`.
 * Fewer than five while the batch is still uploading or if it errored. Throws
 * {@link BatchNotFoundError} on `404`, and if the body isn't a JSON array of file
 * objects. (See the shared call conventions at the top of this module.)
 */
export async function listBatchFiles(
  userId: string,
  id: string,
): Promise<BatchFile[]> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(
    `${base}/batches/${encodeURIComponent(id)}/files`,
    {
      headers: {
        ...auth,
        "X-User-Id": userId,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service GET /batches/${id}/files failed: ${response.status} ${response.statusText}`,
    );
  }

  const body: unknown = await response.json();
  if (!Array.isArray(body) || !body.every(isBatchFile)) {
    throw new Error(
      `mf_service GET /batches/${id}/files returned an unexpected body (not a file array)`,
    );
  }
  return body;
}

/**
 * Fetch a batch download from mf_service and return the raw {@link Response} for
 * a Route Handler to stream back to the browser (the browser can't call
 * mf_service directly — the `X-User-Id` + prod OIDC auth are server-only). Shared
 * by {@link fetchBatchFile} and {@link fetchBatchArchive}.
 *
 * NOTE: no `AbortSignal.timeout` here — a large file/zip can legitimately take
 * longer than {@link REQUEST_TIMEOUT_MS}, and aborting mid-stream would truncate
 * the download. The caller forwards the status/headers and body as-is.
 */
async function fetchBatchDownload(
  userId: string,
  path: string,
): Promise<Response> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  return fetch(`${base}${path}`, {
    headers: { ...auth, "X-User-Id": userId },
    cache: "no-store",
  });
}

/** Fetch one stored file's bytes via `GET /batches/{id}/files/{filename}` (raw Response). */
export function fetchBatchFile(
  userId: string,
  id: string,
  filename: string,
): Promise<Response> {
  return fetchBatchDownload(
    userId,
    `/batches/${encodeURIComponent(id)}/files/${encodeURIComponent(filename)}`,
  );
}

/** Fetch all of a batch's files as a zip via `GET /batches/{id}/files/archive` (raw Response). */
export function fetchBatchArchive(
  userId: string,
  id: string,
): Promise<Response> {
  return fetchBatchDownload(
    userId,
    `/batches/${encodeURIComponent(id)}/files/archive`,
  );
}

/**
 * The stored filename of a processed batch's results workbook — the `.xlsx`
 * whose FIRST sheet is the annotations table the detail page renders (mf_service
 * produces this once processing completes; it replaced the old
 * `mzmine_annotations.csv`). A named constant so the fetch below and the parser
 * call site can't drift from the stored name.
 */
export const RESULTS_FILENAME = "results.xlsx";

/**
 * Fetch the bytes of a batch's results workbook (`results.xlsx`) via
 * `GET /batches/{id}/files/{RESULTS_FILENAME}`, for the detail page to parse
 * (its first sheet is the Annotations table; see `@/lib/parse-xlsx`). Returns
 * the raw bytes because an `.xlsx` is a binary ZIP, not text. Unlike the
 * download fetchers this reads the whole body into memory, so it keeps the
 * standard {@link REQUEST_TIMEOUT_MS} cap (the results file is small tabular
 * data, not a large download). Throws {@link BatchNotFoundError} on `404` (batch
 * absent, or the file not present — e.g. a batch that hasn't finished
 * processing) and on any other non-2xx. (See the shared call conventions at the
 * top of this module.)
 */
export async function fetchResultsWorkbook(
  userId: string,
  id: string,
): Promise<Uint8Array> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(
    `${base}/batches/${encodeURIComponent(id)}/files/${encodeURIComponent(
      RESULTS_FILENAME,
    )}`,
    {
      headers: {
        ...auth,
        "X-User-Id": userId,
        Accept:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service GET /batches/${id}/files/${RESULTS_FILENAME} failed: ${response.status} ${response.statusText}`,
    );
  }

  return new Uint8Array(await response.arrayBuffer());
}

/**
 * The five files a new batch requires (one `multipart/form-data` part each) —
 * the single source of truth for the upload contract: the new-batch dialog
 * renders one input per entry and `createBatch` builds the body from it.
 *   - `key`      — internal id (form state, `createBatch` arg, tests); not sent.
 *   - `field`    — the multipart field name mf_service reads. mf_service keys
 *                  each required part by its FILENAME-WITH-EXTENSION, so `field`
 *                  equals `filename` (e.g. `mzmine_annotations.csv`); it must
 *                  match exactly or the part reads as missing (`422`).
 *   - `filename` — the name mf_service stores the part under; the upload MUST use
 *                  this, NOT the user's arbitrary original filename. Same value
 *                  as `field` (see above).
 *   - `group`    — source tool, for grouping the inputs in the UI.
 *   - `accept`   — expected extension (picker hint + client validation).
 */
export const BATCH_FILE_FIELDS = [
  {
    key: "mzmine_annotations",
    field: "mzmine_annotations.csv",
    filename: "mzmine_annotations.csv",
    group: "mzmine",
    accept: ".csv",
  },
  {
    key: "mzmine_full_feature_table",
    field: "mzmine_full_feature_table.csv",
    filename: "mzmine_full_feature_table.csv",
    group: "mzmine",
    accept: ".csv",
  },
  {
    key: "mzmine_metadata",
    field: "mzmine_metadata.csv",
    filename: "mzmine_metadata.csv",
    group: "mzmine",
    accept: ".csv",
  },
  {
    key: "gnps_feature_table_reformated",
    field: "gnps_feature_table_reformated.csv",
    filename: "gnps_feature_table_reformated.csv",
    group: "gnps",
    accept: ".csv",
  },
  {
    key: "gnps_merged_results",
    field: "gnps_merged_results.tsv",
    filename: "gnps_merged_results.tsv",
    group: "gnps",
    accept: ".tsv",
  },
] as const;

/** The `key` of one required batch file (e.g. `"mzmine_annotations"`). */
export type BatchFileKey = (typeof BATCH_FILE_FIELDS)[number]["key"];

/** The uploaded file for each required slot, keyed by {@link BatchFileKey}. */
export type BatchFiles = Record<BatchFileKey, File>;

/**
 * Thrown by {@link createBatch}/{@link renameBatch} on a `409` (name taken,
 * unique per user). A distinct type so callers can flag the name field
 * specifically without string-matching the message.
 */
export class DuplicateBatchNameError extends Error {
  constructor(name: string) {
    super(`A batch named "${name}" already exists.`);
    this.name = "DuplicateBatchNameError";
  }
}

/**
 * Create a batch and upload its five files via `POST /batches`
 * (`multipart/form-data`). Returns the created `Batch` at status `creating`
 * (mf_service advances it to `created` in the background). Throws
 * {@link DuplicateBatchNameError} on `409`. Each file is sent under its
 * mf_service field name and RENAMED to the {@link BATCH_FILE_FIELDS} filename —
 * the service keys stored files by these fixed names, not the user's. (See the
 * module's shared call conventions.)
 *
 * NOTE: no `AbortSignal.timeout` here — like the download fetchers, this is a
 * large body transfer (up to {@link MAX_BATCH_UPLOAD_BYTES}). The standard 5s
 * cap would abort a multi-second upload mid-flight, surfacing as a generic
 * failure with nothing logged on mf_service (the body never finished arriving).
 */
export async function createBatch(
  userId: string,
  name: string,
  files: BatchFiles,
): Promise<Batch> {
  const form = new FormData();
  form.set("name", name);
  for (const { key, field, filename } of BATCH_FILE_FIELDS) {
    // Third arg is the part's filename: send the service's expected name, not
    // `files[key].name` (the user's arbitrary original filename).
    form.append(field, files[key], filename);
  }

  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/batches`, {
    method: "POST",
    headers: {
      ...auth,
      "X-User-Id": userId,
      Accept: "application/json",
      // Do NOT set Content-Type — the runtime derives multipart/form-data with
      // the correct boundary from the FormData body.
    },
    body: form,
    cache: "no-store",
  });

  if (response.status === 409) {
    throw new DuplicateBatchNameError(name);
  }

  if (!response.ok) {
    throw new Error(
      `mf_service POST /batches failed: ${response.status} ${response.statusText}`,
    );
  }

  return parseBatchResponse(response, "mf_service POST /batches");
}

/**
 * Thrown by {@link renameBatch}/{@link deleteBatch} on a `404` — the batch is
 * absent or owned by someone else (reads as absent). A distinct type so callers
 * can tell "already gone" from a transient failure.
 */
export class BatchNotFoundError extends Error {
  constructor(id: string) {
    super(`Batch "${id}" was not found.`);
    this.name = "BatchNotFoundError";
  }
}

/**
 * Rename a batch via `PATCH /batches/{id}` with a JSON `{ name }` body (name is
 * the only mutable field). Returns the updated `Batch`. Throws
 * {@link DuplicateBatchNameError} on `409` and {@link BatchNotFoundError} on
 * `404`. (See the module's shared call conventions.)
 */
export async function renameBatch(
  userId: string,
  id: string,
  name: string,
): Promise<Batch> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/batches/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: {
      ...auth,
      "X-User-Id": userId,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name }),
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 409) {
    throw new DuplicateBatchNameError(name);
  }
  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service PATCH /batches/${id} failed: ${response.status} ${response.statusText}`,
    );
  }

  return parseBatchResponse(response, `mf_service PATCH /batches/${id}`);
}

/**
 * Delete a batch via `DELETE /batches/{id}`. Resolves on success (a `200`/`204`
 * that may carry no body, so nothing is returned). Throws
 * {@link BatchNotFoundError} on `404`. (See the module's shared call conventions.)
 */
export async function deleteBatch(userId: string, id: string): Promise<void> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/batches/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: {
      ...auth,
      "X-User-Id": userId,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service DELETE /batches/${id} failed: ${response.status} ${response.statusText}`,
    );
  }
}

/**
 * Service identity from `GET /version`: mf_service's own name/description/
 * version plus the `mf_engine` version it runs. Shown on the About page; only
 * the fields the app uses are typed.
 */
export interface ServiceInfo {
  name: string;
  description: string;
  version: string;
  engine_version: string;
}

/**
 * Fetch mf_service's identity/versions via `GET /version`. Not per-user (no
 * `X-User-Id`). Throws if the body lacks the `version`/`engine_version` strings.
 * (See the module's shared call conventions.)
 */
export async function getServiceInfo(): Promise<ServiceInfo> {
  const base = baseUrl();
  const auth = await authHeaders(base);
  const response = await fetch(`${base}/version`, {
    headers: {
      ...auth,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `mf_service GET /version failed: ${response.status} ${response.statusText}`,
    );
  }

  // Guard the shape so a 2xx that isn't the expected object (proxy HTML, or an
  // older service) doesn't surface wrong strings on the About card.
  const body: unknown = await response.json();
  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as Record<string, unknown>).version !== "string" ||
    typeof (body as Record<string, unknown>).engine_version !== "string"
  ) {
    throw new Error(
      "mf_service GET /version returned an unexpected body (missing version/engine_version)",
    );
  }

  return body as ServiceInfo;
}

/**
 * Reduce batches to a total and a per-status count. Every `BatchStatus` is a key
 * of `counts` (zero when none), so callers render stable rows with no missing-key
 * checks. A batch with an unknown status is ignored entirely — not bucketed nor
 * counted — so `total` always reconciles with the rows (the fix for a new state
 * is to add it to `BATCH_STATUSES`).
 */
export function summarizeBatches(batches: Batch[]): BatchSummary {
  const counts = Object.fromEntries(
    BATCH_STATUSES.map((status) => [status, 0]),
  ) as Record<BatchStatus, number>;

  let total = 0;
  for (const batch of batches) {
    // `Object.hasOwn`, not `in`: `in` walks the prototype chain, so a status like
    // "toString" would pass and corrupt `counts` with an inherited key.
    if (Object.hasOwn(counts, batch.status)) {
      counts[batch.status] += 1;
      total += 1;
    }
  }

  return { total, counts };
}
