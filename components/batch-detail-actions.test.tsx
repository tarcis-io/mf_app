import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Capture router.push so the delete-redirect behavior can be asserted.
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

// Stub the two reused dialogs so this test is about the wrapper's own logic
// (which dialog opens, what `batch` it's handed, and what happens on each
// dialog's onDone) rather than the dialogs' internals (covered in their own
// tests). Each stub renders the open dialog when `open`, and surfaces
// `onDone`/`onClose` as buttons the test can click to simulate a completed
// action. It ALSO renders an always-present probe reporting the `batch` prop
// (via `data-batch` = the id, or "none" when null) regardless of `open`, so a
// test can assert the wrapper detaches the batch on close — the unmount-driven
// state reset the real dialogs rely on (see batch-detail-actions.tsx).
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
  }) => (
    <>
      <div data-testid="edit-batch-prop" data-batch={batch?.id ?? "none"} />
      {open ? (
        <div data-testid="edit-dialog" data-batch-id={batch?.id}>
          <button type="button" onClick={onDone}>
            edit-done
          </button>
        </div>
      ) : null}
    </>
  ),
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
  }) => (
    <>
      <div data-testid="delete-batch-prop" data-batch={batch?.id ?? "none"} />
      {open ? (
        <div data-testid="delete-dialog" data-batch-id={batch?.id}>
          <button type="button" onClick={onDone}>
            delete-done
          </button>
        </div>
      ) : null}
    </>
  ),
}));
// Stub the report dialog too; its own behavior is covered in
// generate-report-dialog.test.tsx. The probe surfaces `open` and the columns it
// was handed, so this test asserts only the wrapper's wiring.
vi.mock("@/components/generate-report-dialog", () => ({
  default: ({
    open,
    annotationsColumns,
    abundancesColumns,
  }: {
    open: boolean;
    onClose: () => void;
    batchId: string;
    annotationsColumns: string[] | null;
    abundancesColumns: string[] | null;
  }) =>
    open ? (
      <div
        data-testid="report-dialog"
        data-annotations={(annotationsColumns ?? []).join(",")}
        data-abundances={(abundancesColumns ?? []).join(",")}
      />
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

  // Regression: the dialogs reset their transient state (error banner, typed
  // name) by unmounting their keyed body when `batch` goes null. Since this
  // wrapper owns `open` as independent state while `batch` is always set, it
  // must hand `null` to a closed dialog — otherwise a failed-action banner would
  // linger into the next open. Assert the batch is detached whenever closed.
  it("hands null to the edit dialog while closed, the batch only while open", () => {
    render(<BatchDetailActions batch={BATCH} />);

    const prop = () =>
      screen.getByTestId("edit-batch-prop").getAttribute("data-batch");

    expect(prop()).toBe("none"); // closed initially

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(prop()).toBe("batch-1"); // attached while open

    fireEvent.click(screen.getByRole("button", { name: "edit-done" }));
    expect(prop()).toBe("none"); // detached again on close → body unmounts
  });

  it("hands null to the delete dialog while closed, the batch only while open", () => {
    render(<BatchDetailActions batch={BATCH} />);

    const prop = () =>
      screen.getByTestId("delete-batch-prop").getAttribute("data-batch");

    expect(prop()).toBe("none");

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(prop()).toBe("batch-1");

    // delete-done runs onDeleted, which sets deleteOpen=false (then navigates),
    // so the dialog closes and the batch must detach.
    fireEvent.click(screen.getByRole("button", { name: "delete-done" }));
    expect(prop()).toBe("none");
  });

  it("disables Generate report when the batch has no results", () => {
    render(<BatchDetailActions batch={BATCH} />);

    // No columns passed → nothing to report on, so the button is present but off.
    expect(
      screen.getByRole("button", { name: "Generate report" }),
    ).toBeDisabled();
    expect(screen.queryByTestId("report-dialog")).toBeNull();
  });

  it("opens the report dialog with the result columns when the batch has results", () => {
    render(
      <BatchDetailActions
        batch={BATCH}
        annotationsColumns={["Compound", "Score"]}
        abundancesColumns={["S1"]}
      />,
    );

    const button = screen.getByRole("button", { name: "Generate report" });
    expect(button).toBeEnabled();

    fireEvent.click(button);

    const dialog = screen.getByTestId("report-dialog");
    expect(dialog).toHaveAttribute("data-annotations", "Compound,Score");
    expect(dialog).toHaveAttribute("data-abundances", "S1");
  });
});
