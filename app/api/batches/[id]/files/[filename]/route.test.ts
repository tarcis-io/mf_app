import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The handler reads the session and calls mf-service's raw-Response fetcher.
// Stub both; keep BatchNotFoundError real for the instanceof branch. The real
// streamDownload (pure) runs.
const { auth, fetchBatchFile } = vi.hoisted(() => ({
  auth: vi.fn(),
  fetchBatchFile: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, fetchBatchFile };
});

import { BatchNotFoundError } from "@/lib/mf-service";
import { GET } from "./route";

const req = new Request("http://localhost/api/batches/b1/files/f.csv");
const ctx = (id = "b1", filename = "f.csv") => ({
  params: Promise.resolve({ id, filename }),
});

beforeEach(() => {
  auth.mockResolvedValue({ user: { id: "user-123" } });
  fetchBatchFile.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/batches/[id]/files/[filename]", () => {
  it("401s without a session and never fetches", async () => {
    auth.mockResolvedValue({ user: {} });

    const res = await GET(req, ctx());

    expect(res.status).toBe(401);
    expect(fetchBatchFile).not.toHaveBeenCalled();
  });

  it("passes the session user id, batch id, and filename to the fetcher", async () => {
    fetchBatchFile.mockResolvedValue(new Response("data", { status: 200 }));
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    await GET(req, ctx("batch-9", "mzmine_annotations.csv"));

    expect(fetchBatchFile).toHaveBeenCalledWith(
      "google-sub-xyz",
      "batch-9",
      "mzmine_annotations.csv",
    );
  });

  it("streams the file back, forwarding content-type and content-disposition", async () => {
    fetchBatchFile.mockResolvedValue(
      new Response("file-bytes", {
        status: 200,
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="f.csv"',
        },
      }),
    );

    const res = await GET(req, ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="f.csv"',
    );
    expect(await res.text()).toBe("file-bytes");
  });

  it("404s when mf_service reports the file missing", async () => {
    fetchBatchFile.mockResolvedValue(new Response("", { status: 404 }));

    const res = await GET(req, ctx());

    expect(res.status).toBe(404);
  });

  it("502s when the upstream download fails (non-404)", async () => {
    fetchBatchFile.mockResolvedValue(new Response("", { status: 500 }));

    const res = await GET(req, ctx());

    expect(res.status).toBe(502);
  });

  it("404s when the fetcher throws BatchNotFoundError (batch absent)", async () => {
    fetchBatchFile.mockRejectedValue(new BatchNotFoundError("b1"));

    const res = await GET(req, ctx());

    expect(res.status).toBe(404);
  });
});
