"use server";

import { revalidatePath } from "next/cache";

import { auth } from "@/auth";
import {
  BatchIncompleteError,
  BatchNotFoundError,
  completeBatch,
  createBatch,
  deleteBatch,
  DuplicateBatchNameError,
  MAX_BATCH_NAME_LENGTH,
  renameBatch,
  type BatchCreation,
} from "@/lib/mf-service";

/**
 * What the rename / delete / complete Server Actions return instead of throwing,
 * so the dialog can stay open and show a banner on failure, then close + refresh
 * on success. A discriminated union on `ok`, so after checking `ok` a caller gets
 * the right fields without optional chaining: the failure branch guarantees an
 * `error` message. The optional `duplicate` flag lets a dialog treat a taken name
 * (409) as a field-level problem (mark the input invalid, focus it) rather than a
 * generic banner; delete/complete never set it.
 */
export type BatchActionResult = { ok: true } | BatchActionFailure;

/**
 * The shared failure shape of every batch action. The optional `duplicate` flag
 * lets a dialog treat a taken name (409) as a field-level problem (mark the input
 * invalid, focus it) rather than a generic banner. Named so the shared guards
 * ({@link requireUserId}, {@link validateName}) can return it and both result
 * unions below reuse the identical branch.
 */
export type BatchActionFailure = {
  ok: false;
  duplicate?: boolean;
  error: string;
};

/**
 * What `createBatchAction` returns — step 1 of the create flow. On success it
 * carries the new batch's `id` and the signed upload URLs the dialog needs to PUT
 * each file to Cloud Storage (it does NOT revalidate: the batch is only
 * `creating` until `completeBatchAction` runs). The failure branch is the shared
 * {@link BatchActionFailure} (with the `duplicate` flag for a taken name) so the
 * dialog handles create and the other actions the same way.
 */
export type CreateBatchResult =
  | { ok: true; batchId: string; uploadUrls: BatchCreation["uploadUrls"] }
  | BatchActionFailure;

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
 * Resolve the signed-in user's id, or a ready {@link BatchActionResult} failure
 * the caller early-returns. All three actions open this way; the message and
 * shape live here once so they can't drift (note the field-level `duplicate:
 * false` is included — delete's result type omits it, but a present `false` is
 * assignable to its narrower shape, so one helper serves all three).
 */
async function requireUserId(): Promise<
  { ok: true; userId: string } | { ok: false; result: BatchActionFailure }
> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return {
      ok: false,
      result: {
        ok: false,
        duplicate: false,
        error: "Your session has expired. Please sign in again.",
      },
    };
  }
  return { ok: true, userId };
}

/**
 * Validate a batch name: present/non-empty and within
 * {@link MAX_BATCH_NAME_LENGTH}. Returns the trimmed name on success, or a ready
 * {@link BatchActionResult} failure (with the field-level `duplicate: false`) so
 * the caller can early-return it. Shared by create and rename, keeping both the
 * empty and the too-long checks in one place and worded identically. The input
 * is trimmed here, so callers pass the raw value. The length cap is a fail-fast
 * guard (the dialog inputs also set `maxLength`); mf_service stays the authority
 * on what it accepts.
 */
function validateName(
  raw: string,
): { ok: true; name: string } | { ok: false; result: BatchActionFailure } {
  const name = raw.trim();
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
 * Read the batch name from a form as a string. A non-string entry (a part that
 * arrived as a `File`) becomes `""`, not `String(aFile)` (`"[object File]"`, a
 * non-empty value that would slip past the required-name check). Used by rename,
 * whose trigger is still a `<form action>`; create passes its name directly.
 */
function readName(formData: FormData): string {
  const value = formData.get("name");
  return typeof value === "string" ? value : "";
}

/**
 * Step 1 of the "New batch" flow, behind the dialog. Colocated with the Batches
 * page (not `app/actions.ts`, which is auth) so batch concerns stay together.
 *
 * Runs server-side so `X-User-Id` and the `mf_service` base URL stay off the
 * browser: it reads the session and calls `createBatch`, which returns the new
 * batch plus the signed Cloud Storage upload URLs. The dialog then uploads the
 * files straight to those URLs and calls {@link completeBatchAction}. This does
 * NOT revalidate — the batch is only `creating` until completed — and returns a
 * {@link CreateBatchResult}.
 */
export async function createBatchAction(
  rawName: string,
): Promise<CreateBatchResult> {
  const authed = await requireUserId();
  if (!authed.ok) return authed.result;
  const { userId } = authed;

  const validated = validateName(rawName);
  if (!validated.ok) return validated.result;
  const name = validated.name;

  try {
    const { batch, uploadUrls } = await createBatch(userId, name);
    return { ok: true, batchId: batch.id, uploadUrls };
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
}

/**
 * Step 3 of the create flow: confirm every file has been uploaded, moving the
 * batch from `creating` to `created`. Called by the dialog after all five
 * uploads finish; `id` is the `batchId` from {@link createBatchAction}. Revalidates
 * on success so the new batch appears in the list and home count.
 */
export async function completeBatchAction(
  id: string,
): Promise<BatchActionResult> {
  const authed = await requireUserId();
  if (!authed.ok) return authed.result;
  const { userId } = authed;

  try {
    await completeBatch(userId, id);
  } catch (error) {
    if (error instanceof BatchNotFoundError) {
      return {
        ok: false,
        error: "That batch no longer exists. Please start over.",
      };
    }
    if (error instanceof BatchIncompleteError) {
      return {
        ok: false,
        error: "Some files didn't finish uploading. Please try again.",
      };
    }
    console.error("completeBatchAction: failed to complete batch", error);
    return {
      ok: false,
      error: "Couldn't finish creating the batch. Please try again.",
    };
  }

  revalidateBatchViews();
  return { ok: true };
}

/**
 * Server Action behind the "Edit batch" dialog: rename one batch. `id` is bound
 * by the caller; the new name comes from the form.
 */
export async function renameBatchAction(
  id: string,
  formData: FormData,
): Promise<BatchActionResult> {
  const authed = await requireUserId();
  if (!authed.ok) return authed.result;
  const { userId } = authed;

  const validated = validateName(readName(formData));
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
  const authed = await requireUserId();
  if (!authed.ok) return authed.result;
  const { userId } = authed;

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
