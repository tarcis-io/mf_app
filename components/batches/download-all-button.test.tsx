import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DownloadAllButton from "./download-all-button";

const HREF = "/api/batches/b1/files/archive";

// jsdom implements neither object URLs nor a real download. Stub them and the
// anchor click (capturing it) so saveBlob() runs without navigating.
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;
let downloadFilename: string | null;

beforeEach(() => {
  downloadFilename = null;
  createObjectURL = vi.fn(() => "blob:mock-url");
  revokeObjectURL = vi.fn();
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
  // The anchor is still in the document during the (stubbed) click, so read its
  // download name then — avoids aliasing `this` in the mock.
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    downloadFilename =
      document.querySelector<HTMLAnchorElement>("a[download]")?.download ?? null;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A Response carrying zip bytes plus the archive's Content-Disposition. */
function archiveResponse() {
  // A string body, not a Blob: in this environment undici's Response can't
  // consume jsdom's Blob ("object.stream is not a function"). The body type is
  // irrelevant here — the component reads it via response.blob() and
  // URL.createObjectURL is stubbed — so plain text stands in for the zip bytes.
  return new Response("zip-bytes", {
    status: 200,
    headers: {
      "Content-Disposition": 'attachment; filename="massflowai-batch.zip"',
    },
  });
}

/** A fetch mock that stays pending until the returned `resolve` is called. */
function pendingFetch() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((r) => {
    resolve = r;
  });
  const fetchMock = vi.spyOn(globalThis, "fetch").mockReturnValue(promise);
  return { fetchMock, resolve };
}

describe("DownloadAllButton", () => {
  it("renders an enabled 'Download all' button", () => {
    render(<DownloadAllButton href={HREF} />);
    expect(screen.getByRole("button", { name: "Download all" })).toBeEnabled();
  });

  it("disables and shows a loading label while in flight, then restores on success", async () => {
    const { resolve } = pendingFetch();
    render(<DownloadAllButton href={HREF} />);

    fireEvent.click(screen.getByRole("button", { name: "Download all" }));

    // In flight: disabled, busy, and relabelled.
    const busy = await screen.findByRole("button", { name: /downloading/i });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute("aria-busy", "true");

    resolve(archiveResponse());

    // Settles back to the idle, enabled state.
    await screen.findByRole("button", { name: "Download all" });
    expect(screen.getByRole("button", { name: "Download all" })).toBeEnabled();
  });

  it("fetches once even when clicked repeatedly before it resolves", async () => {
    const { fetchMock, resolve } = pendingFetch();
    render(<DownloadAllButton href={HREF} />);

    const button = screen.getByRole("button", { name: /download all/i });
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    // The whole point: three clicks, one request (not three downloads).
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(HREF);

    resolve(archiveResponse());
    await screen.findByRole("button", { name: "Download all" });
  });

  it("saves the archive with the filename from Content-Disposition on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(archiveResponse());
    render(<DownloadAllButton href={HREF} />);

    fireEvent.click(screen.getByRole("button", { name: "Download all" }));
    await screen.findByRole("button", { name: "Download all" });

    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(downloadFilename).toBe("massflowai-batch.zip");
    // The temporary object URL is revoked (on the next tick) to avoid a leak.
    await vi.waitFor(() => expect(revokeObjectURL).toHaveBeenCalled());
  });

  it("re-enables and logs without saving when the request fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("boom", { status: 502 }),
    );
    render(<DownloadAllButton href={HREF} />);

    fireEvent.click(screen.getByRole("button", { name: "Download all" }));

    await screen.findByRole("button", { name: "Download all" });
    expect(screen.getByRole("button", { name: "Download all" })).toBeEnabled();
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });
});
