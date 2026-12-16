import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { auth, fetchBatchArchive } = vi.hoisted(() => ({
  auth: vi.fn(),
  fetchBatchArchive: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, fetchBatchArchive };
});

import { BatchNotFoundError } from "@/lib/mf-service";
import { GET } from "./route";

const req = new Request("http://localhost/api/batches/b1/files/archive");
const ctx = (id = "b1") => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  auth.mockResolvedValue({ user: { id: "user-123" } });
  fetchBatchArchive.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/batches/[id]/files/archive", () => {
  it("401s without a session and never fetches", async () => {
    auth.mockResolvedValue({ user: {} });

    const res = await GET(req, ctx());

    expect(res.status).toBe(401);
    expect(fetchBatchArchive).not.toHaveBeenCalled();
  });

  it("passes the session user id and batch id to the fetcher", async () => {
    fetchBatchArchive.mockResolvedValue(new Response("zip", { status: 200 }));
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    await GET(req, ctx("batch-9"));

    expect(fetchBatchArchive).toHaveBeenCalledWith("google-sub-xyz", "batch-9");
  });

  it("streams the zip back, forwarding the download headers", async () => {
    fetchBatchArchive.mockResolvedValue(
      new Response("zip-bytes", {
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="batch.zip"',
        },
      }),
    );

    const res = await GET(req, ctx());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="batch.zip"',
    );
    expect(await res.text()).toBe("zip-bytes");
  });

  it("404s when the fetcher throws BatchNotFoundError", async () => {
    fetchBatchArchive.mockRejectedValue(new BatchNotFoundError("b1"));

    const res = await GET(req, ctx());

    expect(res.status).toBe(404);
  });

  it("502s when the upstream archive fails (non-404)", async () => {
    fetchBatchArchive.mockResolvedValue(new Response("", { status: 503 }));

    const res = await GET(req, ctx());

    expect(res.status).toBe(502);
  });
});
