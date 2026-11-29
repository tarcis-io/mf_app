"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import {
  BATCH_FILE_FIELDS,
  BatchNotFoundError,
  createBatch,
  deleteBatch,
  DuplicateBatchNameError,
  renameBatch,
  type BatchFileKey,
  type BatchFiles,
} from "@/lib/mf-service";

/**
 * The result every batch Server Action (create / rename / delete) returns
 * instead of throwing, so the calling dialog can keep itself open and show a
 * banner on failure, then close + refresh on success. A discriminated union on
 * `ok`, so a caller that has checked `ok` gets the right fields with no optional
 * chaining: the success branch carries nothing, and the failure branch
 * *guarantees* an `error` message for the banner. The optional `duplicate` flag
 * lets a dialog treat a taken name (409) as a field-level problem — marking the
 * name input `aria-invalid` and focusing it — rather than a generic banner; the
 * delete action never sets it.
 *   - `{ ok: true }`                      — succeeded; the list has been revalidated.
 *   - `{ ok: false, duplicate: true }`    — the name is already taken (409).
 *   - `{ ok: false, error, duplicate?: false }` — anything else (missing file, network, …).
 */
export type BatchActionResult =
  | { ok: true }
  | { ok: false; duplicate?: boolean; error: string };

/**
 * Revalidate every page whose render depends on the user's batch list, after a
 * create / rename / delete. That's the `/batches` page itself *and* the home
 * page (`/`), whose `BatchesCard` reads the same list for its total + per-status
 * breakdown (see `components/batches-card.tsx`) — without revalidating `/`, the
 * home count would go stale after a mutation made on `/batches`.
 */
function revalidateBatchViews(): void {
  revalidatePath("/batches");
  revalidatePath("/");
}

/**
 * Read the trimmed batch name from a submitted form. `FormData.get` returns
 * `string | File | null`, so a non-string entry (e.g. a part that arrived as a
 * `File`) is treated as absent rather than coerced — `String(aFile)` would yield
 * `"[object File]"`, a non-empty value that would slip past the required-name
 * check. Shared by the create and rename actions.
 */
function readName(formData: FormData): string {
  const value = formData.get("name");
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Server Action behind the "New batch" dialog (see `components/new-batch-dialog`).
 * Colocated with the Batches page rather than in `app/actions.ts` (which is the
 * auth actions) so batch concerns stay together and discoverable.
 *
 * It runs on the server, so the per-user `X-User-Id` and the `mf_service` base
 * URL never reach the browser: the dialog (a Client Component) submits the form
 * fields + files, and this action reads the session, forwards them to
 * `createBatch`, and revalidates the list. Returns a {@link BatchActionResult}.
 */
export async function createBatchAction(
  formData: FormData,
): Promise<BatchActionResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { ok: false, duplicate: false, error: "Your session has expired. Please sign in again." };
  }

  const name = readName(formData);
  if (name === "") {
    return { ok: false, duplicate: false, error: "Please enter a batch name." };
  }

  // Pull the five required files out of the submitted form by their field
  // names. A missing or non-File entry is rejected here rather than sending a
  // malformed request (the dialog also validates, so this is defense-in-depth).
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

  try {
    await createBatch(userId, name, files);
  } catch (error) {
    if (error instanceof DuplicateBatchNameError) {
      return { ok: false, duplicate: true, error: error.message };
    }
    // Log server-side for diagnosability (status / network), but hand the user
    // a generic message rather than leaking internals.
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
 * Server Action behind the "Edit batch" dialog: rename one batch. Same shape
 * and reasoning as `createBatchAction` — runs server-side (so `X-User-Id` stays
 * off the client), returns a typed result so the dialog can show a banner
 * (distinguishing a duplicate name) and close + refresh on success.
 *
 * `id` is bound by the caller (the dialog knows which batch it's editing); the
 * new name comes from the submitted form.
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

  const name = readName(formData);
  if (name === "") {
    return { ok: false, duplicate: false, error: "Please enter a batch name." };
  }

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
 * Server Action behind the "Delete batch" confirmation dialog: delete one
 * batch. Returns a typed result (no `duplicate` case) so the dialog can show a
 * banner on failure and close + refresh on success. `id` is bound by the caller.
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
    // A batch that's already gone is effectively success from the user's point
    // of view: the goal was to remove it. Refresh so the stale row disappears.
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
