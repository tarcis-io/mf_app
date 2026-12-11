import { beforeEach, describe, expect, it, vi } from "vitest";

// The action reads the session via `auth()`, calls `createBatch`, and
// revalidates the page. Stub all three so the test asserts the action's own
// orchestration (session passthrough, result shaping, revalidation) without the
// Auth.js runtime, a real network call, or Next's cache. `createBatch`'s own
// behavior is covered in `lib/mf-service.test.ts`.
const { auth, createBatch, renameBatch, deleteBatch, revalidatePath } =
  vi.hoisted(() => ({
    auth: vi.fn(),
    createBatch: vi.fn(),
    renameBatch: vi.fn(),
    deleteBatch: vi.fn(),
    revalidatePath: vi.fn(),
  }));

vi.mock("@/auth", () => ({ auth }));
vi.mock("next/cache", () => ({ revalidatePath }));

// Keep the real BATCH_FILE_FIELDS + error classes (the actions read the field
// list and do `instanceof` checks); stub only the network calls.
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, createBatch, renameBatch, deleteBatch };
});

import {
  DuplicateBatchNameError,
  BatchNotFoundError,
  BATCH_FILE_FIELDS,
  MAX_BATCH_NAME_LENGTH,
  MAX_BATCH_UPLOAD_BYTES,
} from "@/lib/mf-service";
import {
  createBatchAction,
  deleteBatchAction,
  renameBatchAction,
  type BatchActionResult,
} from "./actions";

/**
 * Assert a result is a failure and return it narrowed to the failure branch, so
 * the `error`/`duplicate` fields can be asserted with the union's types intact
 * (a plain `expect(result.ok).toBe(false)` is a runtime check and doesn't narrow
 * the type). Fails the test with a clear message if the action unexpectedly
 * succeeded.
 */
function expectFailure(
  result: BatchActionResult,
): Extract<BatchActionResult, { ok: false }> {
  if (result.ok) {
    throw new Error("expected a failure result, got a success");
  }
  return result;
}

/** A FormData with a name and all five required files present and non-empty. */
function makeFormData(
  overrides: { name?: string | null; omit?: string; totalBytes?: number } = {},
) {
  const form = new FormData();
  if (overrides.name !== null) {
    form.set("name", overrides.name ?? "Spring run");
  }
  // When `totalBytes` is given, inflate the FIRST file's reported size to that
  // value (File.size is read-only, so define it) so the combined-size guard can
  // be exercised without allocating real bytes.
  for (const [i, { field }] of BATCH_FILE_FIELDS.entries()) {
    if (overrides.omit === field) continue;
    const file = new File(["data"], `${field}.csv`, { type: "text/csv" });
    if (overrides.totalBytes !== undefined && i === 0) {
      Object.defineProperty(file, "size", { value: overrides.totalBytes });
    }
    form.append(field, file);
  }
  return form;
}

beforeEach(() => {
  auth.mockReset();
  createBatch.mockReset();
  renameBatch.mockReset();
  deleteBatch.mockReset();
  revalidatePath.mockReset();
  auth.mockResolvedValue({ user: { id: "user-123" } });
  createBatch.mockResolvedValue({ id: "b1", status: "creating" });
  renameBatch.mockResolvedValue({ id: "b1", name: "Renamed", status: "created" });
  deleteBatch.mockResolvedValue(undefined);
});

describe("createBatchAction", () => {
  it("passes the session user id, name, and files to createBatch", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await createBatchAction(makeFormData({ name: "Spring run" }));

    expect(result.ok).toBe(true);
    expect(createBatch).toHaveBeenCalledOnce();
    const [userId, name, files] = createBatch.mock.calls[0]!;
    expect(userId).toBe("google-sub-xyz");
    expect(name).toBe("Spring run");
    // Every required file key is present in the files object handed to createBatch.
    for (const { key } of BATCH_FILE_FIELDS) {
      expect(files[key], `file ${key}`).toBeInstanceOf(File);
    }
  });

  it("revalidates the batches page, home, AND the detail route on success", async () => {
    await createBatchAction(makeFormData());

    // Every view that reads batch data must refresh: /batches (the list) and /
    // (the home BatchesCard total), plus the dynamic detail route /batches/[id]
    // so a rename shows there without a hard reload.
    expect(revalidatePath).toHaveBeenCalledWith("/batches");
    expect(revalidatePath).toHaveBeenCalledWith("/");
    expect(revalidatePath).toHaveBeenCalledWith("/batches/[id]", "page");
  });

  it("trims the submitted name before sending", async () => {
    await createBatchAction(makeFormData({ name: "  Spring run  " }));

    expect(createBatch.mock.calls[0]![1]).toBe("Spring run");
  });

  it("returns a duplicate result (no throw) when the name is taken", async () => {
    createBatch.mockRejectedValue(new DuplicateBatchNameError("Spring run"));

    const failure = expectFailure(await createBatchAction(makeFormData()));

    expect(failure.duplicate).toBe(true);
    expect(failure.error).toMatch(/already exists/i);
    // A failed create must not revalidate.
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns a generic (non-duplicate) result on any other failure", async () => {
    createBatch.mockRejectedValue(new Error("mf_service POST /batches failed: 422"));

    const failure = expectFailure(await createBatchAction(makeFormData()));

    expect(failure.duplicate).toBe(false);
    expect(failure.error).toBeTruthy();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request without calling createBatch", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await createBatchAction(makeFormData());

    expect(result.ok).toBe(false);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects an empty name without calling createBatch", async () => {
    const result = await createBatchAction(makeFormData({ name: "   " }));

    expect(result.ok).toBe(false);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects a name longer than the max without calling createBatch", async () => {
    const tooLong = "a".repeat(MAX_BATCH_NAME_LENGTH + 1);

    const failure = expectFailure(
      await createBatchAction(makeFormData({ name: tooLong })),
    );

    expect(failure.error).toMatch(/characters or fewer/i);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("accepts a name exactly at the max length", async () => {
    const atLimit = "a".repeat(MAX_BATCH_NAME_LENGTH);

    const result = await createBatchAction(makeFormData({ name: atLimit }));

    expect(result.ok).toBe(true);
    expect(createBatch.mock.calls[0]![1]).toBe(atLimit);
  });

  it("measures length after trimming (surrounding space doesn't count)", async () => {
    // A name that's within the limit once trimmed must pass even if the raw
    // value (with padding) would exceed it — `validateName` trims first.
    const padded = `  ${"a".repeat(MAX_BATCH_NAME_LENGTH)}  `;

    const result = await createBatchAction(makeFormData({ name: padded }));

    expect(result.ok).toBe(true);
    expect(createBatch.mock.calls[0]![1]).toBe("a".repeat(MAX_BATCH_NAME_LENGTH));
  });

  it("rejects when a required file is missing", async () => {
    // Omit one part by its real field name (keyed by filename-with-extension).
    const gnpsMerged = BATCH_FILE_FIELDS.find(
      (f) => f.key === "gnps_merged_results",
    )!.field;

    const failure = expectFailure(
      await createBatchAction(makeFormData({ omit: gnpsMerged })),
    );

    expect(failure.error).toMatch(/five files/i);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects a present-but-empty (zero-byte) file", async () => {
    // A part that's a File but has no content is as useless as a missing one, so
    // the action's `value.size === 0` guard must reject it (defense-in-depth
    // behind the dialog, which validates before submitting).
    const gnpsMerged = BATCH_FILE_FIELDS.find(
      (f) => f.key === "gnps_merged_results",
    )!;
    const form = makeFormData({ omit: gnpsMerged.field });
    form.append(
      gnpsMerged.field,
      new File([], gnpsMerged.filename, { type: "text/tab-separated-values" }),
    );

    const failure = expectFailure(await createBatchAction(form));

    expect(failure.error).toMatch(/five files/i);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects an upload whose combined size exceeds the cap, without calling createBatch", async () => {
    // Over-cap totals must be rejected here with a clear message (not sent on to
    // be rejected by Next's bodySizeLimit as a generic 500). One file alone over
    // the cap puts the combined total over it too.
    const failure = expectFailure(
      await createBatchAction(
        makeFormData({ totalBytes: MAX_BATCH_UPLOAD_BYTES + 1 }),
      ),
    );

    expect(failure.error).toMatch(/more than/i);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("accepts an upload whose combined size is within the cap", async () => {
    // Comfortably under the cap (the other four files add only a few bytes) must
    // pass the guard and reach createBatch — the guard only blocks genuinely
    // oversized uploads.
    const result = await createBatchAction(
      makeFormData({ totalBytes: MAX_BATCH_UPLOAD_BYTES - 1024 }),
    );

    expect(result.ok).toBe(true);
    expect(createBatch).toHaveBeenCalledOnce();
  });
});

/** A FormData carrying just a (trimmed-or-not) name, for the rename action. */
function nameForm(name: string) {
  const form = new FormData();
  form.set("name", name);
  return form;
}

describe("renameBatchAction", () => {
  it("passes the session user id, batch id, and name to renameBatch", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await renameBatchAction("batch-1", nameForm("Renamed"));

    expect(result.ok).toBe(true);
    expect(renameBatch).toHaveBeenCalledWith("google-sub-xyz", "batch-1", "Renamed");
  });

  it("trims the name before sending", async () => {
    await renameBatchAction("batch-1", nameForm("  Renamed  "));
    expect(renameBatch.mock.calls[0]![2]).toBe("Renamed");
  });

  it("revalidates the batches page AND home on success", async () => {
    await renameBatchAction("batch-1", nameForm("Renamed"));
    expect(revalidatePath).toHaveBeenCalledWith("/batches");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it("returns a duplicate result when the new name is taken", async () => {
    renameBatch.mockRejectedValue(new DuplicateBatchNameError("Renamed"));

    const failure = expectFailure(
      await renameBatchAction("batch-1", nameForm("Renamed")),
    );

    expect(failure.duplicate).toBe(true);
    expect(failure.error).toMatch(/already exists/i);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns a not-found result (refresh hint) when the batch is gone", async () => {
    renameBatch.mockRejectedValue(new BatchNotFoundError("batch-1"));

    const failure = expectFailure(
      await renameBatchAction("batch-1", nameForm("Renamed")),
    );

    expect(failure.duplicate).toBe(false);
    expect(failure.error).toMatch(/no longer exists/i);
  });

  it("returns a generic result on any other failure", async () => {
    renameBatch.mockRejectedValue(new Error("boom"));

    const result = await renameBatchAction("batch-1", nameForm("Renamed"));

    expect(result).toMatchObject({ ok: false, duplicate: false });
  });

  it("rejects an empty name without calling renameBatch", async () => {
    const result = await renameBatchAction("batch-1", nameForm("   "));
    expect(result.ok).toBe(false);
    expect(renameBatch).not.toHaveBeenCalled();
  });

  it("rejects a name longer than the max without calling renameBatch", async () => {
    const tooLong = "a".repeat(MAX_BATCH_NAME_LENGTH + 1);

    const failure = expectFailure(
      await renameBatchAction("batch-1", nameForm(tooLong)),
    );

    expect(failure.error).toMatch(/characters or fewer/i);
    expect(renameBatch).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request without calling renameBatch", async () => {
    auth.mockResolvedValue({ user: {} });
    const result = await renameBatchAction("batch-1", nameForm("Renamed"));
    expect(result.ok).toBe(false);
    expect(renameBatch).not.toHaveBeenCalled();
  });
});

describe("deleteBatchAction", () => {
  it("passes the session user id and batch id to deleteBatch, then revalidates", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await deleteBatchAction("batch-1");

    expect(result.ok).toBe(true);
    expect(deleteBatch).toHaveBeenCalledWith("google-sub-xyz", "batch-1");
    expect(revalidatePath).toHaveBeenCalledWith("/batches");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it("treats an already-gone batch (404) as success and still revalidates", async () => {
    deleteBatch.mockRejectedValue(new BatchNotFoundError("batch-1"));

    const result = await deleteBatchAction("batch-1");

    // The user's goal was removal; a 404 means it's already gone — refresh so
    // the stale row disappears (both the list and the home count).
    expect(result.ok).toBe(true);
    expect(revalidatePath).toHaveBeenCalledWith("/batches");
    expect(revalidatePath).toHaveBeenCalledWith("/");
  });

  it("returns an error result on a non-404 failure (no revalidate)", async () => {
    deleteBatch.mockRejectedValue(new Error("boom"));

    const failure = expectFailure(await deleteBatchAction("batch-1"));

    expect(failure.error).toBeTruthy();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("rejects an unauthenticated request without calling deleteBatch", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await deleteBatchAction("batch-1");

    expect(result.ok).toBe(false);
    expect(deleteBatch).not.toHaveBeenCalled();
  });
});
