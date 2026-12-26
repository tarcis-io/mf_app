import { auth } from "@/auth";
import { fetchBatchArchive } from "@/lib/mf-service";
import { handleDownload } from "@/lib/batches/download-proxy";

/**
 * Download proxy for a batch's files as a single zip (the "Download all" action).
 * Like the single-file route it attaches the server-only auth and streams
 * mf_service's archive back, and it checks the session itself.
 *
 * Unlike that route, this path has NO file extension, so the `proxy.ts` matcher
 * (which only excludes extensionful paths) still runs on it — an anonymous
 * request here is redirected to `/login` by the proxy before reaching this
 * handler. The session check below is therefore a second gate (defense-in-depth,
 * and the path that returns a clean `401` to a programmatic caller), not the
 * sole boundary the single-file route's check is. See `proxy.test.ts`, which
 * pins this asymmetry.
 *
 * `archive` is a static segment, so Next matches it ahead of the sibling
 * `[filename]` route — this handler owns `.../files/archive`, that one owns every
 * other filename.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Session checked above (a second gate here — the proxy also runs on this
  // extensionless path); the shared helper does the fetch + stream + 404/502
  // mapping common to both routes.
  return handleDownload(
    () => fetchBatchArchive(userId, id),
    "GET batch archive",
  );
}
