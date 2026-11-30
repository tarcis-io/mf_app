import { auth } from "@/auth";
import { listBatches, type Batch } from "@/lib/mf-service";

/**
 * Result of {@link loadUserBatches}: the user's batches, or an `error` flag when
 * they couldn't load. A discriminated union so callers branch once
 * (`"error" in result`) instead of repeating the session check and try/catch.
 */
export type LoadUserBatchesResult =
  | { batches: Batch[] }
  | { error: true };

/**
 * Load the user's batches for a Server Component card. Shared by the home
 * `BatchesCard` and the `/batches` `BatchesListCard`, which previously
 * duplicated this scaffold: read the session, fetch via `listBatches` (so the
 * base URL and `X-User-Id` header stay off the browser), and turn any failure
 * into an error result rather than throwing to `app/error.tsx` — so a backend
 * hiccup degrades just the card. The failure is logged server-side (with `label`
 * naming the caller) so an outage is diagnosable. On success the caller shapes
 * the batches (summary vs. sorted list) itself.
 *
 * Note for callers: do this (throwing) call outside the JSX you return, then
 * branch — building JSX inside a try/catch is flagged by
 * `react-hooks/error-boundaries` (it can't catch a child's render-time errors),
 * and this call is the only thing needing a catch.
 *
 * @param label short caller name, used only in the error log (e.g. `"BatchesCard"`).
 */
export async function loadUserBatches(
  label: string,
): Promise<LoadUserBatchesResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return { error: true };
  }

  try {
    return { batches: await listBatches(userId) };
  } catch (error) {
    console.error(`${label}: failed to load batches`, error);
    return { error: true };
  }
}
