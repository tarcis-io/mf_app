"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import {
  BATCH_FILE_FIELDS,
  BatchNotFoundError,
  createBatch,
  deleteBatch,
  DuplicateBatchNameError,
  MAX_BATCH_NAME_LENGTH,
  MAX_BATCH_UPLOAD_BYTES,
  MAX_BATCH_UPLOAD_LABEL,
  renameBatch,
  type BatchFileKey,
  type BatchFiles,
} from "@/lib/mf-service";

/**
 * What every batch Server Action (create / rename / delete) returns instead of
 * throwing, so the dialog can stay open and show a banner on failure, then close
 * + refresh on success. A discriminated union on `ok`, so after checking `ok` a
 * caller gets the right fields without optional chaining: the failure branch
 * guarantees an `error` message. The optional `duplicate` flag lets a dialog
 * treat a taken name (409) as a field-level problem (mark the input invalid,
 * focus it) rather than a generic banner; delete never sets it.
 */
export type BatchActionResult =
  | { ok: true }
  | { ok: false; duplicate?: boolean; error: string };

/**
 * Revalidate every page whose render depends on batch data after a mutation:
 * `/batches` and `/` (whose `BatchesCard` reads the same list — without `/`, the
 * home count would go stale after a mutation made on `/batches`), plus the batch
 * **detail** route so a rename shows there without a hard reload. The detail
 * entry uses the dynamic-route form (`"page"` type) so it covers every
 * `/batches/<id>` instance, not one concrete id.
 */
function revalidateBatchViews(): void {
  revalidatePath("/batches");
  revalidatePath("/");
  revalidatePath("/batches/[id]", "page");
}

/**
 * Read the trimmed batch name from a form. A non-string entry (a part that
 * arrived as a `File`) is treated as absent, not coerced — `String(aFile)` is
 * `"[object File]"`, a non-empty value that would slip past the required-name
 * check. Shared by create and rename.
 */
function readName(formData: FormData): string {
  const value = formData.get("name");
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Validate a form's batch name: present/non-empty and within
 * {@link MAX_BATCH_NAME_LENGTH}. Returns the trimmed name on success, or a ready
 * {@link BatchActionResult} failure (with the field-level `duplicate: false`) so
 * the caller can early-return it. Shared by create and rename, keeping both the
 * empty and the too-long checks in one place and worded identically. The length
 * cap is a fail-fast guard (the dialog inputs also set `maxLength`); mf_service
 * stays the authority on what it accepts.
 */
function validateName(
  formData: FormData,
): { ok: true; name: string } | { ok: false; result: BatchActionResult } {
  const name = readName(formData);
  if (name === "") {
    return {
      ok: false,
      result: { ok: false, duplicate: false, error: "Please enter a batch name." },
    };
  }
  if (name.length > MAX_BATCH_NAME_LENGTH) {
    return {
      ok: false,
      result: {
        ok: false,
        duplicate: false,
        error: `Batch name must be ${MAX_BATCH_NAME_LENGTH} characters or fewer.`,
      },
    };
  }
  return { ok: true, name };
}

/**
 * Server Action behind the "New batch" dialog. Colocated with the Batches page
 * (not `app/actions.ts`, which is auth) so batch concerns stay together.
 *
 * Runs server-side, so `X-User-Id` and the `mf_service` base URL stay off the
 * browser: it reads the session, forwards the submitted fields + files to
 * `createBatch`, and revalidates. Returns a {@link BatchActionResult}.
 */
export async function createBatchAction(
  formData: FormData,
): Promise<BatchActionResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { ok: false, duplicate: false, error: "Your session has expired. Please sign in again." };
  }

  const validated = validateName(formData);
  if (!validated.ok) return validated.result;
  const name = validated.name;

  // Pull the five required files by field name. A missing or non-File entry is
  // rejected here rather than sending a malformed request (defense-in-depth —
  // the dialog also validates).
  const files = {} as BatchFiles;
  for (const { key, field } of BATCH_FILE_FIELDS) {
    const value = formData.get(field);
    if (!(value instanceof File) || value.size === 0) {
      return {
        ok: false,
        duplicate: false,
        error: "Please choose all five files.",
      };
    }
    files[key as BatchFileKey] = value;
  }

  // Reject an oversized combined upload with a clear message, rather than let
  // the framework reject the over-`bodySizeLimit` body with a generic 500. The
  // dialog also checks, so this is defense-in-depth. See MAX_BATCH_UPLOAD_BYTES.
  const totalBytes = Object.values(files).reduce(
    (sum, file) => sum + file.size,
    0,
  );
  if (totalBytes > MAX_BATCH_UPLOAD_BYTES) {
    return {
      ok: false,
      duplicate: false,
      error: `The selected files total more than ${MAX_BATCH_UPLOAD_LABEL}. Please upload a smaller batch.`,
    };
  }

  try {
    await createBatch(userId, name, files);
  } catch (error) {
    if (error instanceof DuplicateBatchNameError) {
      return { ok: false, duplicate: true, error: error.message };
    }
    // Log server-side for diagnosability; hand the user a generic message.
    console.error("createBatchAction: failed to create batch", error);
    return {
      ok: false,
      duplicate: false,
      error: "Couldn't create the batch. Please try again.",
    };
  }

  revalidateBatchViews();
  return { ok: true };
}

/**
 * Server Action behind the "Edit batch" dialog: rename one batch. Same shape and
 * reasoning as `createBatchAction`. `id` is bound by the caller; the new name
 * comes from the form.
 */
export async function renameBatchAction(
  id: string,
  formData: FormData,
): Promise<BatchActionResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return {
      ok: false,
      duplicate: false,
      error: "Your session has expired. Please sign in again.",
    };
  }

  const validated = validateName(formData);
  if (!validated.ok) return validated.result;
  const name = validated.name;

  try {
    await renameBatch(userId, id, name);
  } catch (error) {
    if (error instanceof DuplicateBatchNameError) {
      return { ok: false, duplicate: true, error: error.message };
    }
    if (error instanceof BatchNotFoundError) {
      return {
        ok: false,
        duplicate: false,
        error: "That batch no longer exists. Refresh the list and try again.",
      };
    }
    console.error("renameBatchAction: failed to rename batch", error);
    return {
      ok: false,
      duplicate: false,
      error: "Couldn't rename the batch. Please try again.",
    };
  }

  revalidateBatchViews();
  return { ok: true };
}

/**
 * Server Action behind the "Delete batch" dialog: delete one batch. Typed result
 * with no `duplicate` case. `id` is bound by the caller.
 */
export async function deleteBatchAction(
  id: string,
): Promise<BatchActionResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return {
      ok: false,
      error: "Your session has expired. Please sign in again.",
    };
  }

  try {
    await deleteBatch(userId, id);
  } catch (error) {
    // A batch that's already gone is success — the goal was to remove it.
    // Refresh so the stale row disappears.
    if (error instanceof BatchNotFoundError) {
      revalidateBatchViews();
      return { ok: true };
    }
    console.error("deleteBatchAction: failed to delete batch", error);
    return {
      ok: false,
      error: "Couldn't delete the batch. Please try again.",
    };
  }

  revalidateBatchViews();
  return { ok: true };
}
