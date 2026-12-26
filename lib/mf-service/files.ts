/**
 * The batch file endpoints of mf_service (`/batches/{id}/files…`): list the
 * stored files, stream one or the zip back to the browser, and read the results
 * workbook's bytes. The downloads return the raw {@link Response} for a Route
 * Handler to forward (the browser can't call mf_service directly — the
 * `X-User-Id` + prod OIDC auth are server-only).
 */

import { mfFetch, ACCEPT_JSON } from "./client";
import { BatchNotFoundError } from "./errors";
import { RESULTS_FILENAME, type BatchFile } from "./types";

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
 * a Route Handler to stream back to the browser. Shared by {@link fetchBatchFile}
 * and {@link fetchBatchArchive}.
 *
 * NOTE: `timeout: false` — a large file/zip can legitimately take longer than
 * the standard request timeout, and aborting mid-stream would truncate the
 * download. The caller forwards the status/headers and body as-is.
 */
async function fetchBatchDownload(
  userId: string,
  path: string,
): Promise<Response> {
  // No `Accept` (the browser's own Accept isn't forwarded; mf_service sets the
  // media type) and `timeout: false` — a large file/zip can exceed the request
  // timeout and aborting mid-stream would truncate the download.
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
 * Fetch the bytes of a batch's results workbook (`massflowai.xlsx`) via
 * `GET /batches/{id}/files/{RESULTS_FILENAME}`, for the detail page to parse
 * (its first sheet is the Annotations table; see `@/lib/analysis/parse-xlsx`).
 * Returns the raw bytes because an `.xlsx` is a binary ZIP, not text. Unlike the
 * download fetchers this reads the whole body into memory, so it keeps the
 * standard request timeout (the results file is small tabular data, not a large
 * download). Throws {@link BatchNotFoundError} on `404` (batch absent, or the
 * file not present — e.g. a batch that hasn't finished processing) and on any
 * other non-2xx.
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
