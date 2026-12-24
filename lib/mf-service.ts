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
 * Maximum combined size (bytes) of a new batch's five files. A frontend
 * defense-in-depth guard that fails fast with a friendly message before any
 * upload starts — the bytes go browser→Cloud Storage via signed URLs, so this
 * isn't a server limit, just a sanity ceiling the dialog checks pre-submit.
 * mf_service stays the authority on what it ultimately accepts.
 *
 * Binary (IEC): 1 GiB = 1024³ bytes, matching {@link MAX_BATCH_UPLOAD_LABEL} and
 * how `@/lib/format-bytes` renders sizes elsewhere.
 */
export const MAX_BATCH_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB

/** Human-readable {@link MAX_BATCH_UPLOAD_BYTES} for user-facing messages. */
export const MAX_BATCH_UPLOAD_LABEL = "1 GiB";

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

/** The `Accept` header every JSON endpoint sends (not the binary downloads). */
const ACCEPT_JSON: Record<string, string> = { Accept: "application/json" };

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
 * each caller keeps its own status handling (which codes map to
 * {@link BatchNotFoundError}/{@link DuplicateBatchNameError}, body-shape guards)
 * — that's where the real per-endpoint divergence is, so it stays explicit.
 *
 * `baseUrl()` runs first and throws synchronously on a missing URL, so a caller
 * never issues a request without one (and, on the production path, never mints a
 * token for a request it couldn't send).
 */
async function mfFetch(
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

/**
 * List the batches owned by `userId`, newest first, via
 * `GET {MF_SERVICE_URL}/batches`. Additionally throws if the body isn't a JSON
 * array of batch objects.
 */
export async function listBatches(userId: string): Promise<Batch[]> {
  const response = await mfFetch("/batches", { userId, headers: ACCEPT_JSON });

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
 * reads as absent).
 */
export async function getBatch(userId: string, id: string): Promise<Batch> {
  const response = await mfFetch(`/batches/${encodeURIComponent(id)}`, {
    userId,
    headers: ACCEPT_JSON,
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
 * objects.
 */
export async function listBatchFiles(
  userId: string,
  id: string,
): Promise<BatchFile[]> {
  const response = await mfFetch(
    `/batches/${encodeURIComponent(id)}/files`,
    { userId, headers: ACCEPT_JSON },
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
  // No `Accept` (the browser's own Accept isn't forwarded; mf_service sets the
  // media type) and `timeout: false` — a large file/zip can exceed
  // REQUEST_TIMEOUT_MS and aborting mid-stream would truncate the download.
  return mfFetch(path, { userId, timeout: false });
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
 * produces it once processing completes). A named constant so the fetch below
 * and the parser call site can't drift from the stored name.
 */
export const RESULTS_FILENAME = "massflowai.xlsx";

/**
 * Fetch the bytes of a batch's results workbook (`massflowai.xlsx`) via
 * `GET /batches/{id}/files/{RESULTS_FILENAME}`, for the detail page to parse
 * (its first sheet is the Annotations table; see `@/lib/parse-xlsx`). Returns
 * the raw bytes because an `.xlsx` is a binary ZIP, not text. Unlike the
 * download fetchers this reads the whole body into memory, so it keeps the
 * standard {@link REQUEST_TIMEOUT_MS} cap (the results file is small tabular
 * data, not a large download). Throws {@link BatchNotFoundError} on `404` (batch
 * absent, or the file not present — e.g. a batch that hasn't finished
 * processing) and on any other non-2xx.
 */
export async function fetchResultsWorkbook(
  userId: string,
  id: string,
): Promise<Uint8Array> {
  const response = await mfFetch(
    `/batches/${encodeURIComponent(id)}/files/${encodeURIComponent(
      RESULTS_FILENAME,
    )}`,
    {
      userId,
      headers: {
        Accept:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/octet-stream, */*",
      },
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
 * The five files a new batch requires, in upload/display order — the single
 * source of truth for the upload contract: the new-batch dialog renders one
 * input per entry, and the create flow PUTs each file to the signed URL that
 * `createBatch` returns under the matching `filename`.
 *   - `key`      — internal id (form state, {@link BatchFiles}, tests); not sent.
 *   - `filename` — the canonical name mf_service keys the file by, both in the
 *                  `upload_urls` map it returns and as the stored object. The
 *                  upload uses THIS, never the user's arbitrary original filename.
 *   - `group`    — source (`mzmine` / `gnps` / `custom`), for grouping the inputs
 *                  in the UI: MZmine and GNPS exports, plus the files you supply.
 *   - `accept`   — expected extension (picker hint + client validation).
 */
export const BATCH_FILE_FIELDS = [
  {
    key: "mzmine_full_feature_table",
    filename: "mzmine_full_feature_table.csv",
    group: "mzmine",
    accept: ".csv",
  },
  {
    key: "gnps_feature_table_reformated",
    filename: "gnps_feature_table_reformated.csv",
    group: "gnps",
    accept: ".csv",
  },
  {
    key: "gnps_merged_results",
    filename: "gnps_merged_results.tsv",
    group: "gnps",
    accept: ".tsv",
  },
  {
    key: "metadata",
    filename: "metadata.csv",
    group: "custom",
    accept: ".csv",
  },
  {
    key: "annotations",
    filename: "annotations.csv",
    group: "custom",
    accept: ".csv",
  },
] as const;

/** The `key` of one required batch file (e.g. `"mzmine_full_feature_table"`). */
export type BatchFileKey = (typeof BATCH_FILE_FIELDS)[number]["key"];

/** The canonical `filename` of one required batch file (e.g. `"metadata.csv"`). */
export type BatchFilename = (typeof BATCH_FILE_FIELDS)[number]["filename"];

/** The chosen file for each required slot, keyed by {@link BatchFileKey}. */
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
 * The `201` body of `POST /batches`: the new batch (status `creating`) plus one
 * short-lived signed Cloud Storage upload URL per required file, keyed by the
 * canonical {@link BatchFilename}. The browser PUTs each file straight to its URL
 * (the bytes never pass through mf_app or mf_service), then calls
 * {@link completeBatch}. URLs expire quickly (~15 min), so upload promptly.
 */
export interface BatchCreation {
  batch: Batch;
  uploadUrls: Record<BatchFilename, string>;
}

/**
 * Narrow a parsed `POST /batches` body to {@link BatchCreation}: a `batch`
 * object (by {@link isBatch}) plus an `upload_urls` map carrying a string URL for
 * every one of the five required filenames. Guards shape so a misconfigured
 * proxy's HTML or a partial payload fails diagnosably instead of leaving the
 * upload step with missing URLs.
 */
function isBatchCreation(
  value: unknown,
): value is { batch: Batch; upload_urls: Record<BatchFilename, string> } {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!isBatch(record.batch)) return false;
  const urls = record.upload_urls;
  if (typeof urls !== "object" || urls === null) return false;
  const urlMap = urls as Record<string, unknown>;
  return BATCH_FILE_FIELDS.every(
    ({ filename }) => typeof urlMap[filename] === "string",
  );
}

/**
 * Optional abundance configuration for {@link createBatch} — the `POST /batches`
 * body beyond the required `name`. Every field is optional; omit one to let
 * mf_service apply its default (so passing `{}` reproduces the old name-only
 * call).
 */
export interface AbundanceConfig {
  /** How replicates combine. mf_service default: `"mean"`. */
  statistic?: string;
  /** Which per-sample metric to use. mf_service default: `"area"`. */
  measure?: string;
  /**
   * `metadata.csv` column(s) to group abundances by — one `abundances - <field>`
   * tab per field. Omit to let the engine choose (`ATTRIBUTE_Sample_Type` if
   * present, else every candidate column).
   */
  fields?: string[];
}

/**
 * Step 1 of the three-step create flow: `POST /batches` with a JSON body of the
 * required `name` plus any {@link AbundanceConfig} the caller sets (`statistic`,
 * `measure`, `fields`). Unset options are omitted from the body so mf_service
 * applies its own defaults (`mean` / `area` / engine-chosen grouping) — a
 * `undefined` is dropped by `JSON.stringify`, so it never reaches the wire as a
 * `null` that would override the default. Returns the new batch (status
 * `creating`) and a signed upload URL per required file (see
 * {@link BatchCreation}); the caller uploads the bytes browser→Cloud Storage,
 * then calls {@link completeBatch}. Throws {@link DuplicateBatchNameError} on
 * `409` (name taken). (See the module's shared call conventions.)
 */
export async function createBatch(
  userId: string,
  name: string,
  config: AbundanceConfig = {},
): Promise<BatchCreation> {
  const response = await mfFetch("/batches", {
    userId,
    method: "POST",
    // name is required; statistic/measure/fields ride along only when set.
    body: JSON.stringify({
      name,
      statistic: config.statistic,
      measure: config.measure,
      fields: config.fields,
    }),
    headers: { ...ACCEPT_JSON, "Content-Type": "application/json" },
  });

  if (response.status === 409) {
    throw new DuplicateBatchNameError(name);
  }

  if (!response.ok) {
    throw new Error(
      `mf_service POST /batches failed: ${response.status} ${response.statusText}`,
    );
  }

  const body: unknown = await response.json();
  if (!isBatchCreation(body)) {
    throw new Error(
      "mf_service POST /batches returned an unexpected body (not a batch + upload URLs)",
    );
  }
  return { batch: body.batch, uploadUrls: body.upload_urls };
}

/**
 * Step 3 of the create flow: `POST /batches/{id}/complete`, called once every
 * file has been uploaded to its signed URL. Moves the batch from `creating` to
 * `created`. Throws {@link BatchNotFoundError} on `404` (batch absent or another
 * user's) and {@link BatchIncompleteError} on `409` — mf_service returns `409`
 * both when a required file is still missing and when the batch isn't in
 * `creating` (e.g. already completed); the caller shows the message either way.
 */
export async function completeBatch(userId: string, id: string): Promise<Batch> {
  const response = await mfFetch(
    `/batches/${encodeURIComponent(id)}/complete`,
    { userId, method: "POST", headers: ACCEPT_JSON },
  );

  if (response.status === 404) {
    throw new BatchNotFoundError(id);
  }
  if (response.status === 409) {
    throw new BatchIncompleteError(id);
  }
  if (!response.ok) {
    throw new Error(
      `mf_service POST /batches/${id}/complete failed: ${response.status} ${response.statusText}`,
    );
  }

  return parseBatchResponse(response, `mf_service POST /batches/${id}/complete`);
}

/**
 * Thrown by {@link renameBatch}/{@link deleteBatch}/{@link completeBatch} on a
 * `404` — the batch is absent or owned by someone else (reads as absent). A
 * distinct type so callers can tell "already gone" from a transient failure.
 */
export class BatchNotFoundError extends Error {
  constructor(id: string) {
    super(`Batch "${id}" was not found.`);
    this.name = "BatchNotFoundError";
  }
}

/**
 * Thrown by {@link completeBatch} on a `409`: the batch can't be completed —
 * either a required file is still missing, or it isn't in `creating` (e.g.
 * already completed). A distinct type so the create flow shows a "finish the
 * upload / start over" message rather than a generic failure.
 */
export class BatchIncompleteError extends Error {
  constructor(id: string) {
    super(`Batch "${id}" can't be completed; some files are missing.`);
    this.name = "BatchIncompleteError";
  }
}

/**
 * Rename a batch via `PATCH /batches/{id}` with a JSON `{ name }` body (name is
 * the only mutable field). Returns the updated `Batch`. Throws
 * {@link DuplicateBatchNameError} on `409` and {@link BatchNotFoundError} on
 * `404`.
 */
export async function renameBatch(
  userId: string,
  id: string,
  name: string,
): Promise<Batch> {
  const response = await mfFetch(`/batches/${encodeURIComponent(id)}`, {
    userId,
    method: "PATCH",
    body: JSON.stringify({ name }),
    headers: { ...ACCEPT_JSON, "Content-Type": "application/json" },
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
 * {@link BatchNotFoundError} on `404`.
 */
export async function deleteBatch(userId: string, id: string): Promise<void> {
  const response = await mfFetch(`/batches/${encodeURIComponent(id)}`, {
    userId,
    method: "DELETE",
    headers: ACCEPT_JSON,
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
 */
export async function getServiceInfo(): Promise<ServiceInfo> {
  // No `userId` → no `X-User-Id` header: /version is service identity, not
  // per-user.
  const response = await mfFetch("/version", { headers: ACCEPT_JSON });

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
