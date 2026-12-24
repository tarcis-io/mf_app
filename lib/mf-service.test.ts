import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";

// `authHeaders` awaits `connection()` on the production path (to mark the
// token-cache's wall-clock read as request-time under Cache Components). The
// real `connection()` throws when called outside a Next request scope, which
// these direct-call tests are — so stub it to a resolved no-op, matching how it
// behaves inside an actual request/render.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

import {
  BATCH_FILE_FIELDS,
  BATCH_STATUSES,
  BatchIncompleteError,
  BatchNotFoundError,
  completeBatch,
  createBatch,
  deleteBatch,
  DuplicateBatchNameError,
  fetchResultsWorkbook,
  getBatch,
  getServiceInfo,
  listBatches,
  listBatchFiles,
  renameBatch,
  RESULTS_FILENAME,
  summarizeBatches,
  type Batch,
} from "./mf-service";
import { makeBatch } from "@/test/factories";

describe("listBatches", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("GETs {MF_SERVICE_URL}/batches with the X-User-Id header, uncached", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("[]", { status: 200 }));

    await listBatches("google-sub-123");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    // Per-user, live data: must not be cached across requests.
    expect(init?.cache).toBe("no-store");
  });

  it.each([
    ["https://mf-service.massflow.ai/", "one trailing slash"],
    ["https://mf-service.massflow.ai//", "several trailing slashes"],
  ])(
    "strips trailing slashes on the base URL so the path doesn't double up (%s)",
    async (base) => {
      vi.stubEnv("MF_SERVICE_URL", base);
      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("[]", { status: 200 }));

      await listBatches("user-123");

      expect(fetchMock.mock.calls[0]![0]).toBe(
        "https://mf-service.massflow.ai/batches",
      );
    },
  );

  it("returns the parsed batch list on success", async () => {
    const batches = [makeBatch(), makeBatch({ id: "other", status: "error" })];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(batches), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await listBatches("user-123");

    expect(result).toHaveLength(2);
    expect(result[1]!.status).toBe("error");
  });

  it("throws on a non-2xx response (so the caller can show an error state)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("nope", { status: 500, statusText: "Internal Server Error" }),
    );

    await expect(listBatches("user-123")).rejects.toThrow(/500/);
  });

  it("caps the request with an abort signal (so a hung backend doesn't stall)", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("[]", { status: 200 }));

    await listBatches("user-123");

    // The fetch carries an AbortSignal (from AbortSignal.timeout) so the render
    // can't hang indefinitely on mf_service.
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("requests a 5s timeout signal and rejects when it aborts", async () => {
    // Drive the real timeout wiring without faking timers (which don't reliably
    // intercept AbortSignal.timeout): stub AbortSignal.timeout to hand back a
    // controller's signal we can abort on demand, and assert both that the
    // function asks for the 5000ms cap and that an abort propagates as a
    // rejection (how the caller learns a hung backend gave up).
    const controller = new AbortController();
    const timeoutSpy = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValue(controller.signal);

    // A hung backend: fetch only settles if its signal aborts. Handle both
    // orderings — the signal may already be aborted by the time fetch runs (the
    // request builds behind an `await`, so the test's synchronous abort() can
    // land first) or abort later — mirroring how a real fetch rejects on a
    // pre-aborted signal immediately and on a live one when it fires.
    const abortError = () =>
      new DOMException("The operation timed out.", "TimeoutError");
    vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(abortError());
            return;
          }
          init?.signal?.addEventListener("abort", () => reject(abortError()));
        }),
    );

    // Fire the "timeout" before awaiting: whether this lands before or after
    // fetch is reached, the mock above rejects.
    const pending = listBatches("user-123");
    controller.abort();
    await expect(pending).rejects.toThrow(/timed out/i);

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
  });

  it("rejects when fetch itself fails (network error, not a non-2xx)", async () => {
    // A connection refused / DNS failure rejects fetch outright (distinct from
    // an HTTP error response). It must propagate so the caller shows its error
    // state rather than treating it as success.
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("fetch failed"),
    );

    await expect(listBatches("user-123")).rejects.toThrow(/fetch failed/);
  });

  it("throws when the body is valid JSON but not an array", async () => {
    // A 2xx with an object body (e.g. an error envelope) must not flow through
    // to summarizeBatches as if it were a batch list.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "nope" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(listBatches("user-123")).rejects.toThrow(/non-array/);
  });

  it("throws when the array contains a non-batch element", async () => {
    // A 2xx JSON array whose elements aren't batch objects (e.g. an error
    // envelope list, or a partial payload missing id/status) must not flow
    // through to summarizeBatches/the UI as if it were batches. Element shape is
    // validated, not just that the body is an array.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([makeBatch(), { detail: "nope" }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(listBatches("user-123")).rejects.toThrow(/non-batch element/);
  });

  it("throws when the body isn't valid JSON (e.g. an HTML error page)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><title>502</title>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );

    await expect(listBatches("user-123")).rejects.toThrow();
  });

  it("throws when MF_SERVICE_URL is unset", async () => {
    vi.stubEnv("MF_SERVICE_URL", undefined as unknown as string);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(listBatches("user-123")).rejects.toThrow(/MF_SERVICE_URL/);
    // We never attempt the request without a base URL.
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getBatch", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("GETs {MF_SERVICE_URL}/batches/{id} with the X-User-Id header, uncached", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(makeBatch()), { status: 200 }));

    await getBatch("google-sub-123", "batch-1");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches/batch-1");
    expect(init?.method ?? "GET").toBe("GET");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(init?.cache).toBe("no-store");
  });

  it("url-encodes the batch id in the path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(makeBatch()), { status: 200 }));

    await getBatch("user-123", "a/b c");

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://mf-service.massflow.ai/batches/a%2Fb%20c",
    );
  });

  it("returns the parsed batch on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(makeBatch({ name: "Spring run", status: "processed" })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const batch = await getBatch("user-123", "batch-1");
    expect(batch.name).toBe("Spring run");
    expect(batch.status).toBe("processed");
  });

  it("throws BatchNotFoundError on 404 (absent or another user's batch)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(
      getBatch("user-123", "missing"),
    ).rejects.toBeInstanceOf(BatchNotFoundError);
  });

  it("throws a generic error on other non-2xx (not mislabelled as not-found)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const err = await getBatch("user-123", "batch-1").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BatchNotFoundError);
    expect((err as Error).message).toMatch(/500/);
  });

  it("throws when a 2xx body isn't a batch object (shape guard)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><title>oops</title>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );
    await expect(getBatch("user-123", "batch-1")).rejects.toThrow();
  });

  it("caps the request with a 5s abort signal like the other calls", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(makeBatch()), { status: 200 }));

    await getBatch("user-123", "batch-1");

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("throws when MF_SERVICE_URL is unset", async () => {
    vi.stubEnv("MF_SERVICE_URL", undefined as unknown as string);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(getBatch("user-123", "batch-1")).rejects.toThrow(/MF_SERVICE_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("listBatchFiles", () => {
  const FILES = [
    {
      filename: "annotations.csv",
      size: 20480,
      content_type: "text/csv",
      updated: "2026-01-15T09:30:05Z",
    },
  ];

  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("GETs {MF_SERVICE_URL}/batches/{id}/files with X-User-Id, uncached", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(FILES), { status: 200 }));

    await listBatchFiles("google-sub-123", "batch-1");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches/batch-1/files");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(init?.cache).toBe("no-store");
  });

  it("url-encodes the batch id", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("[]", { status: 200 }));

    await listBatchFiles("user-123", "a/b");

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://mf-service.massflow.ai/batches/a%2Fb/files",
    );
  });

  it("returns the parsed file list on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(FILES), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const files = await listBatchFiles("user-123", "batch-1");
    expect(files).toHaveLength(1);
    expect(files[0]!.filename).toBe("annotations.csv");
    expect(files[0]!.size).toBe(20480);
  });

  it("returns an empty array for a batch with no stored files yet", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("[]", { status: 200 }),
    );
    await expect(listBatchFiles("user-123", "batch-1")).resolves.toEqual([]);
  });

  it("throws BatchNotFoundError on 404", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(
      listBatchFiles("user-123", "missing"),
    ).rejects.toBeInstanceOf(BatchNotFoundError);
  });

  it("throws when the body isn't a file array (shape guard)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify([{ nope: true }]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    await expect(listBatchFiles("user-123", "batch-1")).rejects.toThrow();
  });

  it("throws a generic error on other non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const err = await listBatchFiles("user-123", "batch-1").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BatchNotFoundError);
    expect((err as Error).message).toMatch(/500/);
  });
});

describe("getServiceInfo", () => {
  const INFO = {
    name: "mf_service",
    description: "MassFlow service: a FastAPI service exposing the MassFlow engine over HTTP.",
    version: "0.1.0",
    engine_version: "0.1.0",
  };

  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("GETs {MF_SERVICE_URL}/version, uncached, with no X-User-Id (not per-user)", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(INFO), { status: 200 }));

    await getServiceInfo();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/version");
    expect(init?.cache).toBe("no-store");
    // /version is service identity, not per-user — no X-User-Id header.
    expect(new Headers(init?.headers).get("X-User-Id")).toBeNull();
    // Capped by the same 5s abort signal as the other calls (abort-propagation
    // is proven in the listBatches timeout test).
    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns the parsed service info (version + engine_version)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(INFO), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const info = await getServiceInfo();

    expect(info.version).toBe("0.1.0");
    expect(info.engine_version).toBe("0.1.0");
    expect(info.name).toBe("mf_service");
  });

  it("throws on a non-2xx response (so the caller can show 'unavailable')", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("nope", { status: 503, statusText: "Service Unavailable" }),
    );

    await expect(getServiceInfo()).rejects.toThrow(/503/);
  });

  it("throws when the body is missing the version fields", async () => {
    // A 2xx whose body lacks version/engine_version (e.g. an older service or a
    // proxy error page) must not surface the wrong strings on the About card.
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ name: "mf_service" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(getServiceInfo()).rejects.toThrow(/version/);
  });

  it("throws when the body isn't valid JSON (e.g. an HTML error page)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><title>502</title>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );

    await expect(getServiceInfo()).rejects.toThrow();
  });

  it("throws when MF_SERVICE_URL is unset (never attempts the request)", async () => {
    vi.stubEnv("MF_SERVICE_URL", undefined as unknown as string);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(getServiceInfo()).rejects.toThrow(/MF_SERVICE_URL/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("fetchResultsWorkbook", () => {
  // A tiny stand-in for the xlsx bytes — fetchResultsWorkbook returns the raw
  // body untouched, so the actual ZIP contents don't matter here (the real
  // unzip/parse is covered in parse-xlsx.test.ts). We only assert it hands back
  // exactly the bytes mf_service returned.
  const WORKBOOK_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);

  function workbookResponse(status = 200): Response {
    return new Response(WORKBOOK_BYTES, {
      status,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      },
    });
  }

  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("GETs massflowai.xlsx for the batch with the X-User-Id header, uncached", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(workbookResponse());

    await fetchResultsWorkbook("google-sub-123", "batch-1");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      `https://mf-service.massflow.ai/batches/batch-1/files/${RESULTS_FILENAME}`,
    );
    expect(RESULTS_FILENAME).toBe("massflowai.xlsx");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(init?.cache).toBe("no-store");
  });

  it("returns the raw workbook bytes on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(workbookResponse());

    const bytes = await fetchResultsWorkbook("user-123", "batch-1");

    // The exact bytes mf_service sent, as a Uint8Array for the parser.
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual(Array.from(WORKBOOK_BYTES));
  });

  it("caps the request with an abort signal (unlike the raw download fetchers)", async () => {
    // Reading the whole body into memory is a bounded render-time read, so it
    // keeps the standard timeout (the download fetchers deliberately omit it).
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(workbookResponse());

    await fetchResultsWorkbook("user-123", "batch-1");

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
  });

  it("encodes the batch id in the path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(workbookResponse());

    await fetchResultsWorkbook("user-123", "a/b");

    expect(fetchMock.mock.calls[0]![0]).toBe(
      `https://mf-service.massflow.ai/batches/a%2Fb/files/${RESULTS_FILENAME}`,
    );
  });

  it("throws BatchNotFoundError on 404 (batch or file absent)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("not found", { status: 404 }),
    );

    await expect(
      fetchResultsWorkbook("user-123", "missing"),
    ).rejects.toBeInstanceOf(BatchNotFoundError);
  });

  it("throws on any other non-2xx response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("boom", { status: 500, statusText: "Internal Server Error" }),
    );

    await expect(fetchResultsWorkbook("user-123", "batch-1")).rejects.toThrow(
      /500/,
    );
  });

  it("throws when MF_SERVICE_URL is unset (never attempts the request)", async () => {
    vi.stubEnv("MF_SERVICE_URL", undefined as unknown as string);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(fetchResultsWorkbook("user-123", "batch-1")).rejects.toThrow(
      /MF_SERVICE_URL/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("summarizeBatches", () => {
  it("counts the total and every status, including zeros", () => {
    const summary = summarizeBatches([
      makeBatch({ status: "created" }),
      makeBatch({ status: "created" }),
      makeBatch({ status: "processing" }),
      makeBatch({ status: "processed" }),
      makeBatch({ status: "error" }),
    ]);

    expect(summary.total).toBe(5);
    expect(summary.counts).toEqual({
      creating: 0,
      created: 2,
      processing: 1,
      processed: 1,
      error: 1,
    });
  });

  it("returns a zeroed breakdown for an empty list", () => {
    const summary = summarizeBatches([]);

    expect(summary.total).toBe(0);
    for (const status of BATCH_STATUSES) {
      expect(summary.counts[status]).toBe(0);
    }
  });

  it("ignores an unexpected status value entirely (not bucketed, not in the total)", () => {
    const summary = summarizeBatches([
      makeBatch(),
      makeBatch({ status: "bogus" as Batch["status"] }),
    ]);

    // The bad value isn't added to any known bucket...
    const bucketed = Object.values(summary.counts).reduce((a, b) => a + b, 0);
    expect(bucketed).toBe(1);
    // ...and the total excludes it too, so total == sum of the rows (the
    // headline number always reconciles with the per-status breakdown).
    expect(summary.total).toBe(1);
    expect(summary.total).toBe(bucketed);
  });

  it("ignores a status that collides with an Object.prototype key", () => {
    // Regression guard: a membership test using `in` would walk the prototype
    // chain, so these inherited keys would slip past the guard and corrupt
    // `counts` (e.g. counts.toString becoming a mangled string). The own-
    // property check must treat them exactly like any other unknown status.
    const summary = summarizeBatches([
      makeBatch({ status: "toString" as Batch["status"] }),
      makeBatch({ status: "constructor" as Batch["status"] }),
      makeBatch({ status: "hasOwnProperty" as Batch["status"] }),
      makeBatch({ status: "created" }),
    ]);

    // Only the real status is bucketed; no prototype key leaked in.
    expect(summary.counts).toEqual({
      creating: 0,
      created: 1,
      processing: 0,
      processed: 0,
      error: 0,
    });
    // Every known bucket is still a number (not a mangled function string).
    for (const status of BATCH_STATUSES) {
      expect(typeof summary.counts[status]).toBe("number");
    }
    // Only the one real status counts toward the total; the three prototype-key
    // collisions are ignored like any other unknown status, so total == 1 (and
    // reconciles with the single bucketed row).
    expect(summary.total).toBe(1);
  });
});

/**
 * A valid `POST /batches` creation response: the batch (status `creating`) plus
 * one signed upload URL per required filename. `overrides` tweaks the batch.
 */
function makeCreationResponse(overrides: Partial<Batch> = {}) {
  return {
    batch: makeBatch({ status: "creating", ...overrides }),
    upload_urls: Object.fromEntries(
      BATCH_FILE_FIELDS.map(({ filename }) => [
        filename,
        `https://storage.googleapis.com/bucket/${filename}?signature=abc`,
      ]),
    ),
  };
}

describe("createBatch", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("POSTs a JSON {name} body to {MF_SERVICE_URL}/batches with the X-User-Id header", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeCreationResponse()), { status: 201 }),
      );

    await createBatch("google-sub-123", "Spring run");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(new Headers(init?.headers).get("Content-Type")).toBe(
      "application/json",
    );
    // Files no longer post through this call — and with no abundance config, the
    // body is still just the name (the optional options are omitted, not null).
    expect(JSON.parse(init?.body as string)).toEqual({ name: "Spring run" });
    expect(init?.cache).toBe("no-store");
  });

  it("includes statistic, measure and fields in the body when the caller sets them", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeCreationResponse()), { status: 201 }),
      );

    await createBatch("user-123", "Spring run", {
      statistic: "median",
      measure: "height",
      fields: ["ATTRIBUTE_Specie", "ATTRIBUTE_Genus"],
    });

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(init?.body as string)).toEqual({
      name: "Spring run",
      statistic: "median",
      measure: "height",
      fields: ["ATTRIBUTE_Specie", "ATTRIBUTE_Genus"],
    });
  });

  it("omits unset abundance options so mf_service applies its defaults", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeCreationResponse()), { status: 201 }),
      );

    // Only `fields` is set: `statistic`/`measure` must be ABSENT from the body
    // (not `null`), so the service falls back to its mean/area defaults.
    await createBatch("user-123", "Spring run", {
      fields: ["ATTRIBUTE_Specie"],
    });

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(init?.body as string)).toEqual({
      name: "Spring run",
      fields: ["ATTRIBUTE_Specie"],
    });
  });

  it("returns the created batch and one upload URL per required file", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify(makeCreationResponse({ name: "Spring run" })),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { batch, uploadUrls } = await createBatch("user-123", "Spring run");

    expect(batch.name).toBe("Spring run");
    expect(batch.status).toBe("creating");
    // A signed URL keyed by every one of the five canonical filenames.
    for (const { filename } of BATCH_FILE_FIELDS) {
      expect(uploadUrls[filename], `url for ${filename}`).toContain(
        "storage.googleapis.com",
      );
    }
    expect(Object.keys(uploadUrls).sort()).toEqual(
      BATCH_FILE_FIELDS.map((f) => f.filename).sort(),
    );
  });

  it("throws when a 2xx body is a batch but is missing an upload URL (shape guard)", async () => {
    // A 201 that carries the batch but drops one of the five signed URLs would
    // leave the upload step unable to send that file — fail diagnosably instead.
    const partial = makeCreationResponse();
    delete (partial.upload_urls as Record<string, string>)[
      "gnps_merged_results.tsv"
    ];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(partial), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(createBatch("user-123", "Spring run")).rejects.toThrow(
      /unexpected body/,
    );
  });

  it("throws when a 2xx body isn't the creation envelope at all (e.g. proxy HTML)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><title>oops</title>", {
        status: 201,
        headers: { "Content-Type": "text/html" },
      }),
    );

    await expect(createBatch("user-123", "Spring run")).rejects.toThrow();
  });

  it("throws DuplicateBatchNameError on 409 (name taken)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "name taken" }), { status: 409 }),
    );

    await expect(
      createBatch("user-123", "Spring run"),
    ).rejects.toBeInstanceOf(DuplicateBatchNameError);
  });

  it("throws a generic error on other non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("unprocessable", {
        status: 422,
        statusText: "Unprocessable Entity",
      }),
    );

    const err = await createBatch("user-123", "Spring run").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DuplicateBatchNameError);
    expect((err as Error).message).toMatch(/422/);
  });

  it("throws when MF_SERVICE_URL is unset (never attempts the request)", async () => {
    vi.stubEnv("MF_SERVICE_URL", undefined as unknown as string);
    const fetchMock = vi.spyOn(globalThis, "fetch");

    await expect(createBatch("user-123", "Spring run")).rejects.toThrow(
      /MF_SERVICE_URL/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("completeBatch", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("POSTs {MF_SERVICE_URL}/batches/{id}/complete with the X-User-Id header", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeBatch({ status: "created" })), {
          status: 200,
        }),
      );

    await completeBatch("google-sub-123", "batch-1");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches/batch-1/complete");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(init?.cache).toBe("no-store");
  });

  it("url-encodes the batch id in the path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeBatch({ status: "created" })), {
          status: 200,
        }),
      );

    await completeBatch("user-123", "a/b c");

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://mf-service.massflow.ai/batches/a%2Fb%20c/complete",
    );
  });

  it("returns the completed batch on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(makeBatch({ status: "created" })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const batch = await completeBatch("user-123", "batch-1");
    expect(batch.status).toBe("created");
  });

  it("throws BatchNotFoundError on 404", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(
      completeBatch("user-123", "missing"),
    ).rejects.toBeInstanceOf(BatchNotFoundError);
  });

  it("throws BatchIncompleteError on 409 (file missing, or not in 'creating')", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "files missing" }), { status: 409 }),
    );
    await expect(
      completeBatch("user-123", "batch-1"),
    ).rejects.toBeInstanceOf(BatchIncompleteError);
  });

  it("throws a generic error on other non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const err = await completeBatch("user-123", "batch-1").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BatchNotFoundError);
    expect(err).not.toBeInstanceOf(BatchIncompleteError);
    expect((err as Error).message).toMatch(/500/);
  });
});

describe("renameBatch", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("PATCHes {MF_SERVICE_URL}/batches/{id} with JSON {name} and X-User-Id", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(makeBatch({ name: "Renamed" })), {
          status: 200,
        }),
      );

    await renameBatch("google-sub-123", "batch-1", "Renamed");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches/batch-1");
    expect(init?.method).toBe("PATCH");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
    expect(new Headers(init?.headers).get("Content-Type")).toBe(
      "application/json",
    );
    expect(JSON.parse(init?.body as string)).toEqual({ name: "Renamed" });
  });

  it("url-encodes the batch id in the path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(makeBatch()), { status: 200 }));

    await renameBatch("user-123", "a/b c", "Renamed");

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://mf-service.massflow.ai/batches/a%2Fb%20c",
    );
  });

  it("returns the updated batch on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(makeBatch({ name: "Renamed" })), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const batch = await renameBatch("user-123", "batch-1", "Renamed");
    expect(batch.name).toBe("Renamed");
  });

  it("throws when a 2xx body isn't a batch object (shape guard)", async () => {
    // Same shape guard as createBatch: a 200 that isn't a batch object must
    // throw a clear error rather than be cast through (see parseBatchResponse).
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("<!doctype html><title>oops</title>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      }),
    );

    await expect(
      renameBatch("user-123", "batch-1", "Renamed"),
    ).rejects.toThrow();
  });

  it("throws DuplicateBatchNameError on 409", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 409 }),
    );
    await expect(
      renameBatch("user-123", "batch-1", "Taken"),
    ).rejects.toBeInstanceOf(DuplicateBatchNameError);
  });

  it("throws BatchNotFoundError on 404", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(
      renameBatch("user-123", "missing", "Renamed"),
    ).rejects.toBeInstanceOf(BatchNotFoundError);
  });

  it("throws a generic error on other non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const err = await renameBatch("user-123", "batch-1", "Renamed").catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(DuplicateBatchNameError);
    expect(err).not.toBeInstanceOf(BatchNotFoundError);
    expect((err as Error).message).toMatch(/500/);
  });

  it("caps the request with a 5s abort signal like the other calls", async () => {
    // Same cap as listBatches (the abort-propagates-as-rejection mechanism is
    // proven there); here we just confirm this caller also asks for the 5000ms
    // signal and passes it to fetch, so a dropped signal would be caught.
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(makeBatch()), { status: 200 }));

    await renameBatch("user-123", "batch-1", "Renamed");

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("deleteBatch", () => {
  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", "https://mf-service.massflow.ai");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("DELETEs {MF_SERVICE_URL}/batches/{id} with X-User-Id", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await deleteBatch("google-sub-123", "batch-1");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mf-service.massflow.ai/batches/batch-1");
    expect(init?.method).toBe("DELETE");
    expect(new Headers(init?.headers).get("X-User-Id")).toBe("google-sub-123");
  });

  it("resolves on a 204 (no body)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 204 }),
    );
    await expect(deleteBatch("user-123", "batch-1")).resolves.toBeUndefined();
  });

  it("resolves on a 200", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(makeBatch()), { status: 200 }),
    );
    await expect(deleteBatch("user-123", "batch-1")).resolves.toBeUndefined();
  });

  it("throws BatchNotFoundError on 404", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(deleteBatch("user-123", "missing")).rejects.toBeInstanceOf(
      BatchNotFoundError,
    );
  });

  it("throws a generic error on other non-2xx", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 500, statusText: "Internal Server Error" }),
    );
    const err = await deleteBatch("user-123", "batch-1").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(BatchNotFoundError);
    expect((err as Error).message).toMatch(/500/);
  });

  it("caps the request with a 5s abort signal like the other calls", async () => {
    // Same cap as listBatches (abort-propagation is proven there); confirm this
    // caller also requests the 5000ms signal and passes it to fetch.
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await deleteBatch("user-123", "batch-1");

    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(fetchMock.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("service-to-service auth (Google ID token via metadata server)", () => {
  const BASE = "https://mf-service.massflow.ai";
  const METADATA_HOST = "metadata.google.internal";

  // The module caches tokens at module scope, so reset the registry and import a
  // fresh copy per test for a clean cache. Mirrors the resetModules pattern in
  // auth.test.ts.
  async function freshModule() {
    vi.resetModules();
    return import("./mf-service");
  }

  /** Build a (syntactically real) JWT whose `exp` is `secondsFromNow` ahead. */
  function makeJwt(secondsFromNow = 3600): string {
    const b64url = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj))
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
    const exp = Math.floor(Date.now() / 1000) + secondsFromNow;
    return `${b64url({ alg: "RS256", typ: "JWT" })}.${b64url({
      aud: BASE,
      exp,
    })}.signature`;
  }

  const isMetadataCall = (input: unknown) =>
    typeof input === "string" && input.includes(METADATA_HOST);

  /**
   * Install a `fetch` mock that answers the metadata identity request with
   * `token` and every other request with `serviceResponse()`. Returns the spy so
   * tests can inspect calls. `serviceResponse` is a factory so each mf_service
   * call gets a fresh Response (a body can only be read once).
   */
  function stubFetch(
    token: string | (() => string),
    serviceResponse: () => Response = () => new Response("[]", { status: 200 }),
  ) {
    return vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: unknown) => {
        if (isMetadataCall(input)) {
          const value = typeof token === "function" ? token() : token;
          return new Response(value, { status: 200 });
        }
        return serviceResponse();
      });
  }

  /** The metadata calls among a fetch spy's calls. */
  function metadataCalls(fetchMock: MockInstance<typeof fetch>) {
    return fetchMock.mock.calls.filter((call) => isMetadataCall(call[0]));
  }

  beforeEach(() => {
    vi.stubEnv("MF_SERVICE_URL", BASE);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("does NOT attach an Authorization header outside production (never calls the metadata server)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { listBatches } = await freshModule();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("[]", { status: 200 }));

    await listBatches("user-123");

    const headers = new Headers(fetchMock.mock.calls[0]![1]?.headers);
    expect(headers.get("Authorization")).toBeNull();
    // Only the mf_service call happened — the metadata server is never touched.
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(metadataCalls(fetchMock)).toHaveLength(0);
  });

  it("fetches a token from the metadata server and attaches it as a Bearer header in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    const token = makeJwt();
    const fetchMock = stubFetch(token);

    await listBatches("user-123");

    // The metadata request: correct identity URL, audience = the mf_service base
    // URL, and the mandatory Metadata-Flavor header.
    const metadata = metadataCalls(fetchMock)[0]!;
    const url = metadata[0] as string;
    expect(url).toContain(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity",
    );
    expect(url).toContain(`audience=${encodeURIComponent(BASE)}`);
    expect(new Headers(metadata[1]?.headers).get("Metadata-Flavor")).toBe(
      "Google",
    );

    // The mf_service call carries the token as a Bearer header, alongside the
    // per-user X-User-Id.
    const serviceCall = fetchMock.mock.calls.find(
      ([input]) => !isMetadataCall(input),
    )!;
    const headers = new Headers(serviceCall[1]?.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
    expect(headers.get("X-User-Id")).toBe("user-123");
  });

  it("attaches the token on every endpoint (createBatch / getServiceInfo too)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { createBatch, getServiceInfo } = await freshModule();

    const token = makeJwt();
    // One stub body that satisfies both callers: a valid creation envelope
    // (batch + upload_urls) that also carries the version fields getServiceInfo
    // reads. Each gets a fresh Response (a body reads only once).
    const fetchMock = stubFetch(token, () =>
      new Response(
        JSON.stringify({
          batch: makeBatch({ status: "creating" }),
          upload_urls: Object.fromEntries(
            BATCH_FILE_FIELDS.map(({ filename }) => [
              filename,
              `https://storage.googleapis.com/bucket/${filename}`,
            ]),
          ),
          version: "0.1.0",
          engine_version: "0.1.0",
        }),
        { status: 200 },
      ),
    );

    await createBatch("user-123", "Spring run");
    await getServiceInfo();

    const serviceCalls = fetchMock.mock.calls.filter(
      ([input]) => !isMetadataCall(input),
    );
    expect(serviceCalls).toHaveLength(2);
    for (const call of serviceCalls) {
      expect(new Headers(call[1]?.headers).get("Authorization")).toBe(
        `Bearer ${token}`,
      );
    }
  });

  // The 422-auth contract — every per-user batch endpoint sends the prod OIDC
  // token — was proven above only for listBatches/createBatch/getServiceInfo.
  // Pin it for the remaining read/write callers too, so dropping authHeaders()
  // from any one of them (e.g. in a refactor) fails loudly here.
  it.each([
    [
      "getBatch",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.getBatch("user-123", "batch-1"),
      () => new Response(JSON.stringify(makeBatch()), { status: 200 }),
    ],
    [
      "listBatchFiles",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.listBatchFiles("user-123", "batch-1"),
      () => new Response(JSON.stringify([]), { status: 200 }),
    ],
    [
      "renameBatch",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.renameBatch("user-123", "batch-1", "New name"),
      () => new Response(JSON.stringify(makeBatch()), { status: 200 }),
    ],
    [
      "deleteBatch",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.deleteBatch("user-123", "batch-1"),
      () => new Response(null, { status: 204 }),
    ],
  ])(
    "attaches the Bearer token in production on %s",
    async (_name, call, serviceResponse) => {
      vi.stubEnv("NODE_ENV", "production");
      const mod = await freshModule();

      const token = makeJwt();
      const fetchMock = stubFetch(token, serviceResponse);

      await call(mod);

      const serviceCall = fetchMock.mock.calls.find(
        ([input]) => !isMetadataCall(input),
      )!;
      const headers = new Headers(serviceCall[1]?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
      expect(headers.get("X-User-Id")).toBe("user-123");
    },
  );

  // The download fetchers go through `fetchBatchDownload`, which is never tested
  // in production elsewhere — and it's the one call site that both must attach
  // the prod token AND deliberately omits the abort timeout (a large file/zip can
  // run longer than REQUEST_TIMEOUT_MS; aborting mid-stream would truncate it).
  it.each([
    [
      "fetchBatchFile",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.fetchBatchFile("user-123", "batch-1", "results.csv"),
    ],
    [
      "fetchBatchArchive",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.fetchBatchArchive("user-123", "batch-1"),
    ],
  ])(
    "attaches the Bearer token in production on %s (download proxy)",
    async (_name, call) => {
      vi.stubEnv("NODE_ENV", "production");
      const mod = await freshModule();

      const token = makeJwt();
      const fetchMock = stubFetch(token, () =>
        new Response("file-bytes", { status: 200 }),
      );

      await call(mod);

      const serviceCall = fetchMock.mock.calls.find(
        ([input]) => !isMetadataCall(input),
      )!;
      const headers = new Headers(serviceCall[1]?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${token}`);
      expect(headers.get("X-User-Id")).toBe("user-123");
    },
  );

  it("fails the request (and never calls mf_service) when the metadata server errors in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: unknown) => {
        if (isMetadataCall(input)) {
          return new Response("no metadata", {
            status: 500,
            statusText: "Internal Server Error",
          });
        }
        return new Response("[]", { status: 200 });
      });

    const err = await listBatches("user-123").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    // Wrapped with actionable context, preserving the underlying cause.
    expect((err as Error).message).toMatch(/Google ID token/i);
    expect((err as Error).cause).toBeInstanceOf(Error);
    // Must not send an unauthenticated request mf_service would reject: only the
    // metadata attempt happened, never the mf_service call.
    expect(metadataCalls(fetchMock)).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(([input]) => !isMetadataCall(input)),
    ).toHaveLength(0);
  });

  it("fails loudly when the metadata request rejects (network error)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: unknown) => {
      if (isMetadataCall(input)) throw new TypeError("fetch failed");
      return new Response("[]", { status: 200 });
    });

    await expect(listBatches("user-123")).rejects.toThrow(/Google ID token/i);
  });

  it("caches the token across calls while it is fresh (one metadata fetch for many requests)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    const fetchMock = stubFetch(makeJwt(3600)); // valid ~1h

    await listBatches("user-123");
    await listBatches("user-123");
    await listBatches("user-123");

    // Token fetched once from the metadata server, reused for all three calls.
    expect(metadataCalls(fetchMock)).toHaveLength(1);
    expect(
      fetchMock.mock.calls.filter(([input]) => !isMetadataCall(input)),
    ).toHaveLength(3);
  });

  it("re-fetches the token once it is near expiry", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    // `exp` only 60s out — within the 5-min refresh skew, so it's treated as
    // already stale and re-fetched every call.
    const fetchMock = stubFetch(() => makeJwt(60));

    await listBatches("user-123");
    await listBatches("user-123");

    expect(metadataCalls(fetchMock)).toHaveLength(2);
  });

  it("collapses concurrent cache misses into a single metadata fetch (de-dup)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    // Hold the metadata response open so both calls are in flight at once,
    // before either can populate the cache. Without the in-flight de-dup
    // (`inFlight` map) each miss would fire its own metadata request; with it,
    // the second call awaits the first's pending request. Keeping the metadata
    // fetch pending is what makes a cache-only de-dup insufficient here.
    let releaseToken!: () => void;
    const tokenGate = new Promise<void>((r) => {
      releaseToken = r;
    });
    const token = makeJwt();

    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: unknown) => {
        if (isMetadataCall(input)) {
          await tokenGate; // stay pending until released
          return new Response(token, { status: 200 });
        }
        return new Response("[]", { status: 200 });
      });

    // Fire two calls concurrently while the metadata request is still pending.
    const pending = Promise.all([
      listBatches("user-123"),
      listBatches("user-123"),
    ]);
    // Let microtasks run so both reach the (shared) in-flight metadata request.
    await Promise.resolve();
    releaseToken();
    await pending;

    // Exactly one metadata fetch served both concurrent callers.
    expect(metadataCalls(fetchMock)).toHaveLength(1);
    // Both mf_service calls still happened, each with the Bearer token.
    const serviceCalls = fetchMock.mock.calls.filter(
      ([input]) => !isMetadataCall(input),
    );
    expect(serviceCalls).toHaveLength(2);
    for (const call of serviceCalls) {
      expect(new Headers(call[1]?.headers).get("Authorization")).toBe(
        `Bearer ${token}`,
      );
    }
  });

  it("requests the metadata token with format=full (full SA claims)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    const fetchMock = stubFetch(makeJwt());

    await listBatches("user-123");

    // `format=full` makes the metadata server include the service-account email
    // / project claims in the token; dropping it would silently change the token
    // shape, so pin it alongside the audience.
    const url = metadataCalls(fetchMock)[0]![0] as string;
    expect(url).toContain("format=full");
  });

  it("fails loudly when the metadata server returns an empty token body", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    // A 200 with a blank body (whitespace only) is a distinct failure from a
    // non-2xx: the token is unusable, so the call must fail rather than send an
    // empty Bearer. mf_service must never be reached.
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: unknown) => {
        if (isMetadataCall(input)) return new Response("   ", { status: 200 });
        return new Response("[]", { status: 200 });
      });

    const err = await listBatches("user-123").catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/Google ID token/i);
    // The underlying "empty token" error is preserved as the cause.
    expect((err as Error).cause).toBeInstanceOf(Error);
    expect(((err as Error).cause as Error).message).toMatch(/empty token/i);
    expect(
      fetchMock.mock.calls.filter(([input]) => !isMetadataCall(input)),
    ).toHaveLength(0);
  });

  it("caches a token whose exp can't be parsed, using the fallback TTL", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { listBatches } = await freshModule();

    // An opaque, non-JWT token (not three dot-separated parts): the module can't
    // read an `exp`, so `refreshDeadlineFromToken` returns null and it falls back
    // to caching for TOKEN_FALLBACK_TTL_MS (~10 min) rather than re-fetching
    // every call. Two back-to-back calls should therefore share one metadata
    // fetch, and the opaque value is still sent verbatim as the Bearer token.
    const opaqueToken = "opaque-not-a-jwt-token";
    const fetchMock = stubFetch(opaqueToken);

    await listBatches("user-123");
    await listBatches("user-123");

    expect(metadataCalls(fetchMock)).toHaveLength(1);
    const serviceCall = fetchMock.mock.calls.find(
      ([input]) => !isMetadataCall(input),
    )!;
    expect(new Headers(serviceCall[1]?.headers).get("Authorization")).toBe(
      `Bearer ${opaqueToken}`,
    );
  });

  // Regression guard for the deliberate design: the download fetchers must NOT
  // pass an AbortSignal (every other call caps itself with AbortSignal.timeout,
  // but a large file/zip can legitimately exceed REQUEST_TIMEOUT_MS and aborting
  // mid-stream would truncate the download). They stay uncached all the same.
  it.each([
    [
      "fetchBatchFile",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.fetchBatchFile("user-123", "batch-1", "results.csv"),
    ],
    [
      "fetchBatchArchive",
      (m: Awaited<ReturnType<typeof freshModule>>) =>
        m.fetchBatchArchive("user-123", "batch-1"),
    ],
  ])(
    "does not time out %s (no abort signal), but stays uncached",
    async (_name, call) => {
      // Non-production, so no metadata/token round-trip — isolate the fetch init.
      vi.stubEnv("NODE_ENV", "development");
      const mod = await freshModule();

      const fetchMock = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("file-bytes", { status: 200 }));

      await call(mod);

      const init = fetchMock.mock.calls[0]![1];
      expect(init?.signal).toBeUndefined();
      expect(init?.cache).toBe("no-store");
    },
  );
});
