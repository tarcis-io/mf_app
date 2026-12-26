import { describe, expect, it } from "vitest";

import { streamDownload } from "@/lib/batches/download-proxy";

// `streamDownload` turns an mf_service download Response into the browser-facing
// one the Route Handlers return. It's exercised transitively by the file/archive
// route tests, but those mock the upstream to an already-shaped Response, so the
// header-allowlist and status-mapping logic here is covered directly instead —
// in particular that NON-allowlisted upstream headers (auth, cookies, internal)
// are dropped, which a proxy must guarantee.

/** Build an upstream Response with the given status, headers, and optional body. */
function upstream(
  status: number,
  headers: Record<string, string> = {},
  body: BodyInit | null = null,
): Response {
  return new Response(body, { status, headers });
}

describe("streamDownload", () => {
  describe("success (2xx upstream)", () => {
    it("forwards the three download headers and the body, with status 200", async () => {
      const res = streamDownload(
        upstream(
          200,
          {
            "Content-Type": "text/csv",
            "Content-Disposition": 'attachment; filename="results.csv"',
            "Content-Length": "9",
          },
          "col1,col2",
        ),
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/csv");
      expect(res.headers.get("content-disposition")).toBe(
        'attachment; filename="results.csv"',
      );
      expect(res.headers.get("content-length")).toBe("9");
      expect(await res.text()).toBe("col1,col2");
    });

    it("drops upstream headers outside the allowlist (no auth/cookie/internal leak)", () => {
      const res = streamDownload(
        upstream(200, {
          "Content-Type": "application/zip",
          // None of these may reach the browser.
          "Set-Cookie": "session=secret",
          Authorization: "Bearer internal-token",
          "X-Internal-Trace": "abc-123",
          "WWW-Authenticate": "Bearer",
        }),
      );

      expect(res.headers.get("content-type")).toBe("application/zip");
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("authorization")).toBeNull();
      expect(res.headers.get("x-internal-trace")).toBeNull();
      expect(res.headers.get("www-authenticate")).toBeNull();
    });

    it("omits a download header the upstream didn't send (no empty values)", () => {
      // Only Content-Type present upstream → the other two aren't invented.
      const res = streamDownload(upstream(200, { "Content-Type": "text/tab-separated-values" }));

      expect(res.headers.get("content-type")).toBe("text/tab-separated-values");
      expect(res.headers.has("content-disposition")).toBe(false);
      expect(res.headers.has("content-length")).toBe(false);
    });

    it("forwards the raw body stream unchanged for a larger payload", async () => {
      const body = "x".repeat(10_000);
      const res = streamDownload(upstream(200, { "Content-Type": "application/zip" }, body));

      expect(await res.text()).toBe(body);
    });
  });

  describe("failure (non-2xx upstream)", () => {
    it("passes a 404 straight through as 404 Not found", async () => {
      const res = streamDownload(upstream(404));

      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
    });

    it("maps any other non-2xx to 502 Download failed", async () => {
      for (const status of [403, 500, 503]) {
        const res = streamDownload(upstream(status));

        expect(res.status).toBe(502);
        expect(await res.text()).toBe("Download failed");
      }
    });

    it("does NOT forward upstream headers on a failure response", () => {
      const res = streamDownload(
        upstream(500, {
          "Content-Type": "text/html",
          "Content-Disposition": 'attachment; filename="leak.html"',
          "Set-Cookie": "session=secret",
        }),
      );

      // The 502 body is the helper's own plain-text message, carrying none of
      // the upstream headers (so a failing backend can't set cookies/disposition).
      expect(res.status).toBe(502);
      expect(res.headers.get("content-disposition")).toBeNull();
      expect(res.headers.get("set-cookie")).toBeNull();
    });
  });
});
