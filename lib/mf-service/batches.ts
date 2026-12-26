/**
 * The batch CRUD endpoints of mf_service (`/batches…`), plus `summarizeBatches`
 * (the app derives totals here because mf_service has no counts endpoint). Each
 * call sends `X-User-Id` (the caller's Google `sub`), scoping the batch to its
 * owner; mf_service returns `422` without it. The response shape-guards used only
 * here are kept private to this module.
 */

import { mfFetch, ACCEPT_JSON } from "./client";
import {
  BatchIncompleteError,
  BatchNotFoundError,
  DuplicateBatchNameError,
} from "./errors";
import {
  BATCH_FILE_FIELDS,
  BATCH_STATUSES,
  type AbundanceConfig,
  type Batch,
  type BatchCreation,
  type BatchFilename,
  type BatchStatus,
  type BatchSummary,
} from "./types";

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
