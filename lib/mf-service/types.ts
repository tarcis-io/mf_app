/**
 * The mf_service batch domain: the types and constants its responses and the
 * app's callers share. A leaf module (no imports) — the request layer
 * (`client`), the endpoint groups (`batches`, `files`, `version`), and the app
 * all build on it. The runtime shape-guards live with the endpoint that uses
 * them (`batches`, `files`), so this stays types + constants.
 */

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
 * how `@/lib/format/bytes` renders sizes elsewhere.
 */
export const MAX_BATCH_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GiB

/** Human-readable {@link MAX_BATCH_UPLOAD_BYTES} for user-facing messages. */
export const MAX_BATCH_UPLOAD_LABEL = "1 GiB";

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

/**
 * The stored filename of a processed batch's results workbook — the `.xlsx`
 * whose FIRST sheet is the annotations table the detail page renders (mf_service
 * produces it once processing completes). A named constant so the fetch and
 * the parser call site can't drift from the stored name.
 */
export const RESULTS_FILENAME = "massflowai.xlsx";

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
