import { auth } from "@/auth";
import { BatchNotFoundError, fetchBatchFile } from "@/lib/mf-service";
import { streamDownload } from "@/lib/download-proxy";

/**
 * Download proxy for a single stored batch file.
 *
 * The browser can't call mf_service directly — the `X-User-Id` and the
 * production OIDC token are server-only (see `@/lib/mf-service`). So the Files
 * card links here; this handler attaches the auth, fetches the file, and streams
 * it back.
 *
 * The session check here is load-bearing, not just defense-in-depth: the
 * `proxy.ts` matcher excludes any path with a file extension, and these URLs end
 * in `.csv`/`.tsv`, so the proxy does NOT gate them — this handler is the SOLE
 * auth boundary. An anonymous request gets a 401 (not a login redirect, which is
 * fine for an API-style endpoint; the links only render on an authenticated
 * page).
 *
 * This differs from the sibling `archive` route, whose path has no extension and
 * so IS still gated by the proxy in addition to its own check. See that route
 * and `proxy.test.ts`.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; filename: string }> },
) {
  const { id, filename } = await params;
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    return streamDownload(await fetchBatchFile(userId, id, filename));
  } catch (error) {
    if (error instanceof BatchNotFoundError) {
      return new Response("Not found", { status: 404 });
    }
    console.error("GET batch file: download failed", error);
    return new Response("Download failed", { status: 502 });
  }
}
