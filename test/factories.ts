import type { Batch, BatchFile } from "@/lib/mf-service";

// Shared test data factories. Each returns a complete, valid object with sane
// defaults that any test can override field-by-field. Defaults are DETERMINISTIC
// (fixed id/name/date) so tests comparing two factory results with `toEqual`
// stay stable; a test that renders a *list* (where React needs distinct keys, or
// where rows must be told apart) passes an explicit `id`/`name` per item.

/**
 * A {@link Batch} with default fields, merged with `overrides`. The default
 * `status` is `"created"`; pass `{ status }` for another lifecycle state.
 */
export function makeBatch(overrides: Partial<Batch> = {}): Batch {
  return {
    id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    user_id: "user-123",
    name: "Spring run",
    created: "2026-01-15T09:30:00Z",
    status: "created",
    error_message: null,
    ...overrides,
  };
}

/**
 * A {@link BatchFile} with default fields, merged with `overrides`. Defaults to
 * a small CSV; pass `{ filename, size, content_type }` to vary it.
 */
export function makeBatchFile(overrides: Partial<BatchFile> = {}): BatchFile {
  return {
    filename: "mzmine_annotations.csv",
    size: 20480, // 20 KB
    content_type: "text/csv",
    updated: "2026-01-15T09:30:05Z",
    ...overrides,
  };
}
