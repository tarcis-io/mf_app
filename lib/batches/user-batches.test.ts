import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeBatch } from "@/test/factories";

// loadUserBatches reads the session via `auth()` and fetches via `listBatches`.
// Stub both so we test the helper's own orchestration (session check, error
// shaping, logging) without the Auth.js runtime or a real network call. The
// card consumers (batches-card / batches-list-card) also exercise it end-to-end.
const { auth, listBatches } = vi.hoisted(() => ({
  auth: vi.fn(),
  listBatches: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, listBatches };
});

import { loadUserBatches } from "./user-batches";

beforeEach(() => {
  auth.mockReset();
  listBatches.mockReset();
  auth.mockResolvedValue({ user: { id: "user-123" } });
  listBatches.mockResolvedValue([makeBatch()]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loadUserBatches", () => {
  it("returns the batches for the signed-in user, passing the id to listBatches", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });

    const result = await loadUserBatches("Test");

    expect(result).toEqual({ batches: [makeBatch()] });
    expect(listBatches).toHaveBeenCalledWith("google-sub-xyz");
  });

  it("returns an error result (without calling listBatches) when the session has no user id", async () => {
    auth.mockResolvedValue({ user: {} });

    const result = await loadUserBatches("Test");

    expect(result).toEqual({ error: true });
    expect(listBatches).not.toHaveBeenCalled();
  });

  it("returns an error result when listBatches throws, and logs it with the label", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    listBatches.mockRejectedValue(new Error("mf_service GET /batches failed: 500"));

    const result = await loadUserBatches("BatchesCard");

    expect(result).toEqual({ error: true });
    // The failure is logged server-side (with the caller's label) so a backend
    // outage is diagnosable rather than a silent error state.
    expect(logSpy).toHaveBeenCalledOnce();
    expect(logSpy.mock.calls[0]![0]).toContain("BatchesCard");
  });

  it("re-throws Next's hanging-promise rejection instead of swallowing it", async () => {
    // Regression guard for the production error: under Cache Components / PPR,
    // Next aborts a still-in-flight fetch() when the prerender completes by
    // rejecting it with an internal error whose digest is
    // `HANGING_PROMISE_REJECTION`. That control-flow signal must propagate (so
    // the framework can finish the prerender) — not be caught and turned into
    // `{ error: true }`, which mislabels the card and leaves the rejection
    // unhandled (logged as an error in prod). `unstable_rethrow` recognizes it
    // by that digest; we reproduce one here.
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const hangingPromise = Object.assign(
      new Error("During prerendering, fetch() rejects when the prerender is complete."),
      { digest: "HANGING_PROMISE_REJECTION" },
    );
    listBatches.mockRejectedValue(hangingPromise);

    await expect(loadUserBatches("BatchesCard")).rejects.toBe(hangingPromise);
    // It's control flow, not a real failure, so it must NOT be logged as one.
    expect(logSpy).not.toHaveBeenCalled();
  });
});
