/**
 * Typed errors the mf_service client throws for the status codes callers branch
 * on, so they don't string-match messages. Kept in their own leaf module (no
 * imports) so every other part of the client can depend on them without cycles.
 */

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
