import { auth } from "@/auth";
import { BatchNotFoundError, fetchBatchArchive } from "@/lib/mf-service";
import { streamDownload } from "@/lib/download-proxy";

/**
 * Download proxy for a batch's files as a single zip (the "Download all" action).
 * Same reasoning as the single-file route: attaches the server-only auth and
 * streams mf_service's archive back. Session-checked.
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

  try {
    return streamDownload(await fetchBatchArchive(userId, id));
  } catch (error) {
    if (error instanceof BatchNotFoundError) {
      return new Response("Not found", { status: 404 });
    }
    console.error("GET batch archive: download failed", error);
    return new Response("Download failed", { status: 502 });
  }
}
