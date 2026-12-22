import { beforeEach, describe, expect, it, vi } from "vitest";

// The actions read the session via `auth()`, call the mf-service client, and
// revalidate. Stub those so the test asserts each action's own orchestration
// (session passthrough, result shaping, revalidation) without the Auth.js
// runtime, a real network call, or Next's cache. The client's own behavior is
// covered in `lib/mf-service.test.ts`.
const {
  auth,
  createBatch,
  completeBatch,
  renameBatch,
  deleteBatch,
  revalidatePath,
} = vi.hoisted(() => ({
  auth: vi.fn(),
  createBatch: vi.fn(),
  completeBatch: vi.fn(),
  renameBatch: vi.fn(),
  deleteBatch: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("next/cache", () => ({ revalidatePath }));

// Keep the real BATCH_FILE_FIELDS + error classes (the actions/tests read the
// file list and do `instanceof` checks); stub only the network calls.
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, createBatch, completeBatch, renameBatch, deleteBatch };
});

import {
  DuplicateBatchNameError,
  BatchIncompleteError,
  BatchNotFoundError,
  BATCH_FILE_FIELDS,
  MAX_BATCH_NAME_LENGTH,
} from "@/lib/mf-service";
import {
  completeBatchAction,
  createBatchAction,
  deleteBatchAction,
  renameBatchAction,
} from "./actions";

/**
 * Assert a result is a failure and return it narrowed to the failure branch, so
 * the `error`/`duplicate` fields can be asserted with the union's types intact
 * (a plain `expect(result.ok).toBe(false)` is a runtime check and doesn't narrow
 * the type). Generic over the result type so it serves both the create and the
 * rename/delete/complete actions. Fails the test if the action unexpectedly
 * succeeded.
 */
function expectFailure<T extends { ok: boolean }>(
  result: T,
): Extract<T, { ok: false }> {
  if (result.ok) {
    throw new Error("expected a failure result, got a success");
  }
  return result as Extract<T, { ok: false }>;
}

/** A successful `createBatch` return: the `creating` batch + one signed URL per file. */
function creationResult() {
  return {
    batch: { id: "b1", name: "Spring run", status: "creating" },
    uploadUrls: Object.fromEntries(
      BATCH_FILE_FIELDS.map(({ filename }) => [
        filename,
        `https://storage.googleapis.com/bucket/${filename}`,
      ]),
    ),
  };
}

beforeEach(() => {
  auth.mockReset();
  createBatch.mockReset();
  completeBatch.mockReset();
  renameBatch.mockReset();
  deleteBatch.mockReset();
  revalidatePath.mockReset();
  auth.mockResolvedValue({ user: { id: "user-123" } });
  createBatch.mockResolvedValue(creationResult());
  completeBatch.mockResolvedValue({ id: "b1", status: "created" });
  renameBatch.mockResolvedValue({ id: "b1", name: "Renamed", status: "created" });
  deleteBatch.mockResolvedValue(undefined);
});

describe("createBatchAction", () => {
  it("passes the session user id and name to createBatch, returning the upload URLs", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await createBatchAction("Spring run");

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(createBatch).toHaveBeenCalledWith("google-sub-xyz", "Spring run");
    expect(result.batchId).toBe("b1");
    // The dialog needs a signed URL for every required file.
    for (const { filename } of BATCH_FILE_FIELDS) {
      expect(result.uploadUrls[filename], `url for ${filename}`).toContain(
        "storage.googleapis.com",
      );
    }
  });

  it("does NOT revalidate on create (the batch is only 'creating' until completed)", async () => {
    await createBatchAction("Spring run");

    // Revalidation happens in completeBatchAction, not here — the new batch
    // isn't listable yet.
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("trims the submitted name before sending", async () => {
    await createBatchAction("  Spring run  ");

    expect(createBatch.mock.calls[0]![1]).toBe("Spring run");
  });

  it("returns a duplicate result (no throw) when the name is taken", async () => {
    createBatch.mockRejectedValue(new DuplicateBatchNameError("Spring run"));

    const failure = expectFailure(await createBatchAction("Spring run"));

    expect(failure.duplicate).toBe(true);
    expect(failure.error).toMatch(/already exists/i);
  });

  it("returns a generic (non-duplicate) result on any other failure", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    createBatch.mockRejectedValue(new Error("mf_service POST /batches failed: 500"));

    const failure = expectFailure(await createBatchAction("Spring run"));

    expect(failure.duplicate).toBe(false);
    expect(failure.error).toBeTruthy();
    // The underlying failure is logged server-side for diagnosability.
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rejects an unauthenticated request without calling createBatch", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await createBatchAction("Spring run");

    expect(result.ok).toBe(false);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects an empty name without calling createBatch", async () => {
    const result = await createBatchAction("   ");

    expect(result.ok).toBe(false);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("rejects a name longer than the max without calling createBatch", async () => {
    const tooLong = "a".repeat(MAX_BATCH_NAME_LENGTH + 1);

    const failure = expectFailure(await createBatchAction(tooLong));

    expect(failure.error).toMatch(/characters or fewer/i);
    expect(createBatch).not.toHaveBeenCalled();
  });

  it("accepts a name exactly at the max length", async () => {
    const atLimit = "a".repeat(MAX_BATCH_NAME_LENGTH);

    const result = await createBatchAction(atLimit);

    expect(result.ok).toBe(true);
    expect(createBatch.mock.calls[0]![1]).toBe(atLimit);
  });

  it("measures length after trimming (surrounding space doesn't count)", async () => {
    // A name within the limit once trimmed must pass even if the raw value (with
    // padding) would exceed it — `validateName` trims first.
    const padded = `  ${"a".repeat(MAX_BATCH_NAME_LENGTH)}  `;

    const result = await createBatchAction(padded);

    expect(result.ok).toBe(true);
    expect(createBatch.mock.calls[0]![1]).toBe("a".repeat(MAX_BATCH_NAME_LENGTH));
  });
});

describe("completeBatchAction", () => {
  it("completes the batch and revalidates every batch view on success", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await completeBatchAction("b1");

    expect(result.ok).toBe(true);
    expect(completeBatch).toHaveBeenCalledWith("google-sub-xyz", "b1");
    // Now the batch is listable, so refresh the list, the home count, and the
    // dynamic detail route.
    expect(revalidatePath).toHaveBeenCalledWith("/batches");
    expect(revalidatePath).toHaveBeenCalledWith("/");
    expect(revalidatePath).toHaveBeenCalledWith("/batches/[id]", "page");
  });

  it("returns a 'start over' error when the batch is gone (404)", async () => {
    completeBatch.mockRejectedValue(new BatchNotFoundError("b1"));

    const failure = expectFailure(await completeBatchAction("b1"));

    expect(failure.error).toMatch(/no longer exists/i);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns a 'try again' error when files didn't all upload (409)", async () => {
    completeBatch.mockRejectedValue(new BatchIncompleteError("b1"));

    const failure = expectFailure(await completeBatchAction("b1"));

    expect(failure.error).toMatch(/didn't finish uploading/i);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("returns a generic result on any other failure", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    completeBatch.mockRejectedValue(new Error("boom"));

    const failure = expectFailure(await completeBatchAction("b1"));

    expect(failure.error).toBeTruthy();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rejects an unauthenticated request without calling completeBatch", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await completeBatchAction("b1");

    expect(result.ok).toBe(false);
    expect(completeBatch).not.toHaveBeenCalled();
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
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    renameBatch.mockRejectedValue(new Error("boom"));

    const result = await renameBatchAction("batch-1", nameForm("Renamed"));

    expect(result).toMatchObject({ ok: false, duplicate: false });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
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
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    deleteBatch.mockRejectedValue(new Error("boom"));

    const failure = expectFailure(await deleteBatchAction("batch-1"));

    expect(failure.error).toBeTruthy();
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rejects an unauthenticated request without calling deleteBatch", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await deleteBatchAction("batch-1");

    expect(result.ok).toBe(false);
    expect(deleteBatch).not.toHaveBeenCalled();
  });
});
