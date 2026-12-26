import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { uploadToSignedUrl } from "@/lib/batches/upload-to-signed-url";

/**
 * A controllable fake XMLHttpRequest. `uploadToSignedUrl` wires up `open`/`send`
 * and the event handlers; the test drives it by invoking the captured instance's
 * handlers (onload/onerror/onabort) and emitting `upload.onprogress`. This avoids
 * a real network and gives deterministic control over each outcome.
 */
class FakeXHR {
  static last: FakeXHR | null = null;

  method = "";
  url = "";
  status = 0;
  statusText = "";
  sent: unknown = undefined;
  aborted = false;

  upload: { onprogress: ((e: ProgressEventLike) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXHR.last = this;
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  send(body: unknown) {
    this.sent = body;
  }

  abort() {
    this.aborted = true;
    this.onabort?.();
  }

  /** Simulate a completed response with the given status. */
  respond(status: number, statusText = "") {
    this.status = status;
    this.statusText = statusText;
    this.onload?.();
  }

  /** Simulate a network-level failure. */
  fail() {
    this.onerror?.();
  }

  /** Emit an upload progress event. */
  progress(loaded: number, total: number, lengthComputable = true) {
    this.upload.onprogress?.({ loaded, total, lengthComputable });
  }
}

interface ProgressEventLike {
  loaded: number;
  total: number;
  lengthComputable: boolean;
}

const theFile = () => new File(["abc"], "annotations.csv", { type: "text/csv" });
const URL = "https://storage.googleapis.com/bucket/obj?signature=xyz";

beforeEach(() => {
  FakeXHR.last = null;
  vi.stubGlobal("XMLHttpRequest", FakeXHR as unknown as typeof XMLHttpRequest);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("uploadToSignedUrl", () => {
  it("PUTs the file to the signed URL and resolves on a 2xx", async () => {
    const promise = uploadToSignedUrl(URL, theFile());
    const xhr = FakeXHR.last!;

    expect(xhr.method).toBe("PUT");
    expect(xhr.url).toBe(URL);
    expect(xhr.sent).toBeInstanceOf(File);

    xhr.respond(200);
    await expect(promise).resolves.toBeUndefined();
  });

  it("resolves on any 2xx (e.g. 201)", async () => {
    const promise = uploadToSignedUrl(URL, theFile());
    FakeXHR.last!.respond(201);
    await expect(promise).resolves.toBeUndefined();
  });

  it("rejects on a non-2xx response, naming the file", async () => {
    const promise = uploadToSignedUrl(URL, theFile());
    FakeXHR.last!.respond(403, "Forbidden");
    await expect(promise).rejects.toThrow(/403.*annotations\.csv/);
  });

  it("rejects on a network error", async () => {
    const promise = uploadToSignedUrl(URL, theFile());
    FakeXHR.last!.fail();
    await expect(promise).rejects.toThrow(/network error/i);
  });

  it("reports progress as a clamped 0–1 fraction", async () => {
    const onProgress = vi.fn();
    const promise = uploadToSignedUrl(URL, theFile(), { onProgress });
    const xhr = FakeXHR.last!;

    xhr.progress(25, 100);
    xhr.progress(100, 100);

    expect(onProgress).toHaveBeenNthCalledWith(1, {
      loaded: 25,
      total: 100,
      fraction: 0.25,
    });
    expect(onProgress).toHaveBeenNthCalledWith(2, {
      loaded: 100,
      total: 100,
      fraction: 1,
    });

    xhr.respond(200);
    await promise;
  });

  it("reports fraction 0 when the total length is unknown", async () => {
    const onProgress = vi.fn();
    const promise = uploadToSignedUrl(URL, theFile(), { onProgress });
    FakeXHR.last!.progress(500, 0, false);

    expect(onProgress).toHaveBeenCalledWith({
      loaded: 500,
      total: 0,
      fraction: 0,
    });

    FakeXHR.last!.respond(200);
    await promise;
  });

  it("aborts the request when the signal fires, rejecting with an AbortError", async () => {
    const controller = new AbortController();
    const promise = uploadToSignedUrl(URL, theFile(), {
      signal: controller.signal,
    });
    const xhr = FakeXHR.last!;

    controller.abort();

    expect(xhr.aborted).toBe(true);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects immediately and never opens a request when already aborted", async () => {
    const controller = new AbortController();
    controller.abort();

    const promise = uploadToSignedUrl(URL, theFile(), {
      signal: controller.signal,
    });

    // No XHR was constructed for an already-aborted signal.
    expect(FakeXHR.last).toBeNull();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("aborts mid-transfer: a signal that fires after progress has begun stops the XHR and rejects", async () => {
    // The real create flow's Cancel/unmount aborts an upload that's already
    // streaming bytes (not just a freshly-opened one). Drive a few progress
    // events first, then abort, and assert the in-flight request is torn down
    // and the promise rejects with an AbortError.
    const onProgress = vi.fn();
    const controller = new AbortController();
    const promise = uploadToSignedUrl(URL, theFile(), {
      signal: controller.signal,
      onProgress,
    });
    const xhr = FakeXHR.last!;

    // Bytes are flowing.
    xhr.progress(30, 100);
    xhr.progress(60, 100);
    expect(onProgress).toHaveBeenCalledTimes(2);
    expect(xhr.aborted).toBe(false);

    // Cancel while in flight.
    controller.abort();

    expect(xhr.aborted).toBe(true);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("removes the signal's abort listener once the upload settles (no leak, no late abort)", async () => {
    // The XHR holds a reference to the request, so the `abort` listener must be
    // dropped when the upload ends — otherwise a later abort() on a reused signal
    // would call into a finished request. Resolve the upload, then fire abort()
    // and confirm the (already-settled) XHR is not touched again.
    const controller = new AbortController();
    const promise = uploadToSignedUrl(URL, theFile(), {
      signal: controller.signal,
    });
    const xhr = FakeXHR.last!;

    xhr.respond(200);
    await expect(promise).resolves.toBeUndefined();

    // Listener was removed on settle: a post-settle abort is a no-op on this XHR.
    controller.abort();
    expect(xhr.aborted).toBe(false);
  });
});
