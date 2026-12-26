import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BATCH_FILE_FIELDS, type BatchFiles } from "@/lib/mf-service";

// Mock the two Server Actions and the browser upload helper so the test drives
// the three-step flow deterministically, without a network or the Auth.js
// runtime. Each is covered on its own (actions.test.ts, upload-to-signed-url.test.ts).
const {
  createBatchAction,
  completeBatchAction,
  deleteBatchAction,
  uploadToSignedUrl,
} = vi.hoisted(() => ({
  createBatchAction: vi.fn(),
  completeBatchAction: vi.fn(),
  deleteBatchAction: vi.fn(),
  uploadToSignedUrl: vi.fn(),
}));
vi.mock("@/app/batches/actions", () => ({
  createBatchAction,
  completeBatchAction,
  deleteBatchAction,
}));
vi.mock("@/lib/batches/upload-to-signed-url", () => ({ uploadToSignedUrl }));

import BatchCreateProgress from "./create-progress";

/** A complete BatchFiles map (one dummy File per slot). */
function makeFiles(): BatchFiles {
  const files = {} as BatchFiles;
  for (const { key, filename } of BATCH_FILE_FIELDS) {
    files[key] = new File(["data"], filename, { type: "text/csv" });
  }
  return files;
}

/** A successful createBatchAction result with one URL per file. */
function creation() {
  return {
    ok: true as const,
    batchId: "b1",
    uploadUrls: Object.fromEntries(
      BATCH_FILE_FIELDS.map(({ filename }) => [
        filename,
        `https://storage.googleapis.com/bucket/${filename}`,
      ]),
    ),
  };
}

function renderProgress(overrides: { onDone?: () => void; onCancel?: () => void } = {}) {
  const onDone = overrides.onDone ?? vi.fn();
  const onCancel = overrides.onCancel ?? vi.fn();
  render(
    <BatchCreateProgress
      name="Spring run"
      files={makeFiles()}
      onDone={onDone}
      onCancel={onCancel}
    />,
  );
  return { onDone, onCancel };
}

beforeEach(() => {
  createBatchAction.mockReset();
  completeBatchAction.mockReset();
  deleteBatchAction.mockReset();
  uploadToSignedUrl.mockReset();
  createBatchAction.mockResolvedValue(creation());
  uploadToSignedUrl.mockResolvedValue(undefined);
  completeBatchAction.mockResolvedValue({ ok: true });
  deleteBatchAction.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("BatchCreateProgress", () => {
  it("runs the full flow: create, upload every file, complete, then onDone", async () => {
    const { onDone } = renderProgress();

    // Creates the batch with the given name.
    await vi.waitFor(() =>
      expect(createBatchAction).toHaveBeenCalledWith("Spring run"),
    );

    // Uploads all five files, each to its matching signed URL.
    await vi.waitFor(() =>
      expect(uploadToSignedUrl).toHaveBeenCalledTimes(BATCH_FILE_FIELDS.length),
    );
    for (const { filename } of BATCH_FILE_FIELDS) {
      const call = uploadToSignedUrl.mock.calls.find(([url]) =>
        (url as string).endsWith(filename),
      );
      expect(call, `upload for ${filename}`).toBeTruthy();
    }

    // Confirms the batch, then signals completion to the parent.
    await vi.waitFor(() =>
      expect(completeBatchAction).toHaveBeenCalledWith("b1"),
    );
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("lists every required file as a row", async () => {
    renderProgress();
    for (const { filename } of BATCH_FILE_FIELDS) {
      expect(screen.getByText(filename)).toBeInTheDocument();
    }
  });

  it("stops and offers Try again when the create step fails", async () => {
    createBatchAction.mockResolvedValue({
      ok: false,
      duplicate: true,
      error: 'A batch named "Spring run" already exists.',
    });
    const { onDone } = renderProgress();

    expect(await screen.findByRole("alert")).toHaveTextContent(/already exists/i);
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    expect(uploadToSignedUrl).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("stops and offers Try again when an upload fails", async () => {
    uploadToSignedUrl.mockRejectedValueOnce(new Error("upload failed: 403"));
    const { onDone } = renderProgress();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't upload/i,
    );
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
    // It stopped at the first failure — never confirmed the batch.
    expect(completeBatchAction).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("surfaces the complete step's failure (e.g. a missing file)", async () => {
    completeBatchAction.mockResolvedValue({
      ok: false,
      error: "Some files didn't finish uploading. Please try again.",
    });
    const { onDone } = renderProgress();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /didn't finish uploading/i,
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it("re-attempts create on retry when the batch was never created", async () => {
    // A failure AT create means no batch exists yet, so retry must create it.
    createBatchAction.mockResolvedValueOnce({
      ok: false,
      error: "Couldn't create the batch. Please try again.",
    });
    const { onDone } = renderProgress();

    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(createBatchAction).toHaveBeenCalledTimes(1);

    // Retry: the default (success) mock now applies, so the whole flow completes.
    fireEvent.click(retry);

    await vi.waitFor(() => expect(createBatchAction).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("clears the previous error on retry (no lingering 'Upload stopped' banner)", async () => {
    // Regression guard: Try again must re-enter the running state and clear the
    // failure banner — not keep showing "Upload stopped" + the error while it
    // actually re-runs the flow. (Retry goes through resetAndRun, not run.)
    createBatchAction.mockResolvedValueOnce({
      ok: false,
      error: "Couldn't create the batch. Please try again.",
    });
    renderProgress();

    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(retry);

    // The banner clears when the retry starts (the default success mocks then let
    // the flow finish), rather than lingering through the retry.
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("retry RESUMES the upload without creating the batch again", async () => {
    // The batch is created, then an upload fails. Retry must reuse the existing
    // batch (not call createBatchAction a second time, which would 409 on the
    // duplicate name — the bug this guards against) and re-run the uploads.
    uploadToSignedUrl.mockRejectedValueOnce(new Error("upload failed: 403"));
    const { onDone } = renderProgress();

    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(createBatchAction).toHaveBeenCalledTimes(1);

    fireEvent.click(retry);

    // Completes this time, and createBatchAction was NOT called again.
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(createBatchAction).toHaveBeenCalledTimes(1);
    expect(completeBatchAction).toHaveBeenCalledWith("b1");
  });

  it("retry does not re-upload files that already succeeded", async () => {
    // First attempt: the last file fails after the first four upload. On retry,
    // only the failed file is re-sent — the four done ones are skipped.
    uploadToSignedUrl
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("upload failed: 500"));
    const { onDone } = renderProgress();

    const retry = await screen.findByRole("button", { name: /try again/i });
    expect(uploadToSignedUrl).toHaveBeenCalledTimes(5); // four ok + one failed

    fireEvent.click(retry);

    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    // Only one more upload (the retried file), not five — total 6.
    expect(uploadToSignedUrl).toHaveBeenCalledTimes(6);
  });

  it("shows no action buttons while the flow is running (only on failure)", async () => {
    // Hold the create step open so the running state is observable.
    let resolveCreate!: (v: ReturnType<typeof creation>) => void;
    createBatchAction.mockReturnValue(
      new Promise((r) => {
        resolveCreate = r;
      }),
    );
    renderProgress();

    // Mid-flight: no Cancel, no Try again — the dialog is pinned open.
    await vi.waitFor(() => expect(createBatchAction).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByRole("button", { name: /try again/i })).toBeNull();

    resolveCreate(creation());
  });

  it("Cancel after a CREATE failure just closes (no batch exists to delete)", async () => {
    createBatchAction.mockResolvedValue({
      ok: false,
      error: "Couldn't create the batch. Please try again.",
    });
    const { onCancel } = renderProgress();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
    // No batch was created, so nothing to delete.
    expect(deleteBatchAction).not.toHaveBeenCalled();
  });

  it("Cancel after an UPLOAD failure deletes the half-created batch, then closes", async () => {
    // The batch was created, then an upload failed. Cancel must delete it so it
    // doesn't linger in `creating`.
    uploadToSignedUrl.mockRejectedValueOnce(new Error("upload failed: 403"));
    const { onCancel } = renderProgress();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await vi.waitFor(() =>
      expect(deleteBatchAction).toHaveBeenCalledWith("b1"),
    );
    await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
  });

  it("still closes if the cancel-delete fails (timeout sweep is the backstop)", async () => {
    // The delete failure is logged server-side; silence it so the test output
    // stays clean (same pattern as the other actions' error tests).
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    uploadToSignedUrl.mockRejectedValueOnce(new Error("upload failed: 403"));
    deleteBatchAction.mockRejectedValue(new Error("delete boom"));
    const { onCancel } = renderProgress();

    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await vi.waitFor(() => expect(onCancel).toHaveBeenCalledOnce());
    errorSpy.mockRestore();
  });
});
