import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Capture router.push so the delete-redirect behavior can be asserted.
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

// Stub the two reused dialogs so this test is about the wrapper's own logic
// (which dialog opens, and what happens on each dialog's onDone) rather than the
// dialogs' internals (covered in their own tests). Each stub renders only while
// `open`, exposes the batch it was handed, and surfaces `onDone`/`onClose` as
// buttons the test can click to simulate a completed action.
vi.mock("@/components/edit-batch-dialog", () => ({
  default: ({
    batch,
    open,
    onDone,
  }: {
    batch: { id: string; name: string } | null;
    open: boolean;
    onDone: () => void;
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="edit-dialog" data-batch-id={batch?.id}>
        <button type="button" onClick={onDone}>
          edit-done
        </button>
      </div>
    ) : null,
}));
vi.mock("@/components/delete-batch-dialog", () => ({
  default: ({
    batch,
    open,
    onDone,
  }: {
    batch: { id: string; name: string } | null;
    open: boolean;
    onDone: () => void;
    onClose: () => void;
  }) =>
    open ? (
      <div data-testid="delete-dialog" data-batch-id={batch?.id}>
        <button type="button" onClick={onDone}>
          delete-done
        </button>
      </div>
    ) : null,
}));

import BatchDetailActions from "./batch-detail-actions";

const BATCH = { id: "batch-1", name: "Spring run" };

beforeEach(() => {
  push.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("BatchDetailActions", () => {
  it("renders Edit and Delete triggers with no dialog open initially", () => {
    render(<BatchDetailActions batch={BATCH} />);

    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.queryByTestId("edit-dialog")).toBeNull();
    expect(screen.queryByTestId("delete-dialog")).toBeNull();
  });

  it("opens the edit dialog (with the batch) when Edit is clicked", () => {
    render(<BatchDetailActions batch={BATCH} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const dialog = screen.getByTestId("edit-dialog");
    expect(dialog).toHaveAttribute("data-batch-id", "batch-1");
  });

  it("closes the edit dialog on done WITHOUT navigating (rename refreshes in place)", () => {
    render(<BatchDetailActions batch={BATCH} />);

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "edit-done" }));

    expect(screen.queryByTestId("edit-dialog")).toBeNull();
    // A rename keeps the user on the detail page (revalidation updates it).
    expect(push).not.toHaveBeenCalled();
  });

  it("opens the delete dialog (with the batch) when Delete is clicked", () => {
    render(<BatchDetailActions batch={BATCH} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(screen.getByTestId("delete-dialog")).toHaveAttribute(
      "data-batch-id",
      "batch-1",
    );
  });

  it("redirects to /batches after a successful delete (the batch is gone)", () => {
    render(<BatchDetailActions batch={BATCH} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "delete-done" }));

    // The detail route would 404 now, so the wrapper navigates to the list.
    expect(push).toHaveBeenCalledWith("/batches");
    expect(screen.queryByTestId("delete-dialog")).toBeNull();
  });
});
