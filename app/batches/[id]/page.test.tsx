import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BatchNotFoundError, type Batch } from "@/lib/mf-service";

// The page reads the session via `auth()` and fetches via `@/lib/mf-service`.
// Stub both so the test drives rendering directly, without the Auth.js runtime
// or a real network call (the client's fetch behavior is covered in
// `lib/mf-service.test.ts`).
const { auth, getBatch } = vi.hoisted(() => ({
  auth: vi.fn(),
  getBatch: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, getBatch };
});

// `notFound()` throws a sentinel in Next; model that so the test can assert the
// not-found path without pulling in the real navigation runtime.
const NOT_FOUND = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
}));

// The Edit/Delete actions are a Client Component with its own behavior; stub it
// to a marker so this test stays about the page's data rendering. Its real
// behavior (dialogs, redirect-on-delete) is exercised via the dialog tests.
vi.mock("@/components/batch-detail-actions", () => ({
  default: ({ batch }: { batch: { id: string; name: string } }) => (
    <div data-testid="detail-actions" data-batch-id={batch.id}>
      actions for {batch.name}
    </div>
  ),
}));

import { BatchCard } from "./page";

function makeBatch(overrides: Partial<Batch> = {}): Batch {
  return {
    id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    user_id: "user-123",
    name: "Spring run",
    created: "2026-01-15T09:30:00Z",
    status: "created",
    error_message: null,
    ...overrides,
  };
}

/** Render the async Server Component by awaiting its resolved tree. */
async function renderCard(id = "batch-1") {
  // BatchCard takes the `params` promise (resolved inside the Suspense boundary
  // in the real page), so hand it a resolved one here.
  render(await BatchCard({ params: Promise.resolve({ id }) }));
}

beforeEach(() => {
  auth.mockResolvedValue({ user: { id: "user-123" } });
  getBatch.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("BatchCard (detail page)", () => {
  it("passes the session user id and route id through to getBatch", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });
    getBatch.mockResolvedValue(makeBatch());

    await renderCard("batch-42");

    expect(getBatch).toHaveBeenCalledWith("google-sub-xyz", "batch-42");
  });

  it("renders the name, id, status, and formatted created date", async () => {
    getBatch.mockResolvedValue(
      makeBatch({
        id: "abc-123",
        name: "Autumn run",
        status: "processed",
        created: "2026-01-15T09:30:00Z",
      }),
    );

    await renderCard();

    expect(screen.getByText("Autumn run")).toBeInTheDocument();
    expect(screen.getByText("abc-123")).toBeInTheDocument();
    // Status is shown via the shared badge (label text).
    expect(screen.getByText("Processed")).toBeInTheDocument();
    // en-GB + UTC → "15 Jan 2026", with the raw ISO kept as the <time> value.
    const time = screen.getByText("15 Jan 2026");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("dateTime", "2026-01-15T09:30:00Z");
  });

  it("titles the card 'Batch' and renders the batches icon", async () => {
    getBatch.mockResolvedValue(makeBatch());

    await renderCard();

    const heading = screen.getByRole("heading", { name: "Batch" });
    const icon = heading.querySelector("svg");
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("wires the Edit/Delete actions with the batch id and name", async () => {
    getBatch.mockResolvedValue(makeBatch({ id: "xyz-9", name: "Winter run" }));

    await renderCard();

    const actions = screen.getByTestId("detail-actions");
    expect(actions).toHaveAttribute("data-batch-id", "xyz-9");
    expect(actions).toHaveTextContent("Winter run");
  });

  it("calls notFound() when mf_service returns 404 (absent/other user's batch)", async () => {
    getBatch.mockRejectedValue(new BatchNotFoundError("missing"));

    await expect(renderCard("missing")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("calls notFound() when the session has no user id (and never fetches)", async () => {
    auth.mockResolvedValue({ user: {} });

    await expect(renderCard()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("re-throws a non-404 failure (so the error boundary shows, not a 404)", async () => {
    // A transient backend error must NOT be mislabelled as not-found.
    getBatch.mockRejectedValue(
      new Error("mf_service GET /batches/batch-1 failed: 500"),
    );

    await expect(renderCard()).rejects.toThrow(/500/);
  });
});
