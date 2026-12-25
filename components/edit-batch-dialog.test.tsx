import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The dialog renames via renameBatchAction (a "use server" module). Stub it so
// the test drives the dialog's own behavior without the Auth.js runtime or a
// network call. The action's behavior is covered in app/batches/actions.test.ts.
const { renameBatchAction } = vi.hoisted(() => ({ renameBatchAction: vi.fn() }));
vi.mock("@/app/batches/actions", () => ({ renameBatchAction }));

import { MAX_BATCH_NAME_LENGTH } from "@/lib/mf-service";
import EditBatchDialog from "./edit-batch-dialog";

const BATCH = { id: "batch-1", name: "Spring run" };

function dialogEl(): HTMLDialogElement {
  return document.querySelector("dialog") as HTMLDialogElement;
}

/** Submit the form directly (jsdom doesn't dispatch submit from a button click). */
function submitForm() {
  fireEvent.submit(document.querySelector("form") as HTMLFormElement);
}

beforeEach(() => {
  renameBatchAction.mockReset();
  renameBatchAction.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("EditBatchDialog", () => {
  it("prefills the name field with the batch's current name when open", () => {
    render(
      <EditBatchDialog
        batch={BATCH}
        open
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Edit batch" });
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Spring run");
  });

  it("focuses the Name field on open so the user can edit immediately", () => {
    render(
      <EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />,
    );

    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("caps the Name field length client-side (matches the Server Action bound)", () => {
    render(
      <EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />,
    );

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "maxLength",
      String(MAX_BATCH_NAME_LENGTH),
    );
  });

  it("re-disables 'Edit batch' when the name is reverted to the original", () => {
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />);

    const submit = screen.getByRole("button", { name: /edit batch/i });
    const nameInput = screen.getByLabelText("Name");

    // Change away from the original → enabled...
    fireEvent.change(nameInput, { target: { value: "Renamed" } });
    expect(submit).toBeEnabled();

    // ...then type it back to exactly the original → a rename-to-same no-op, so
    // the submit must disable again (canSubmit requires trimmed !== batch.name).
    fireEvent.change(nameInput, { target: { value: BATCH.name } });
    expect(submit).toBeDisabled();
  });

  it("disables 'Edit batch' until the name changes to a new non-empty value", () => {
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />);

    const submit = screen.getByRole("button", { name: /edit batch/i });
    // A real form-submit button (the tests submit via the form's submit event),
    // so a regression to type="button" would stop triggering onSubmit live.
    expect(submit).toHaveAttribute("type", "submit");
    // Unchanged -> disabled (renaming to the same value is a no-op).
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });
    expect(submit).toBeDisabled(); // empty

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    expect(submit).toBeEnabled();
  });

  it("calls renameBatchAction with the batch id + new name and closes on success", async () => {
    const onDone = vi.fn();
    renameBatchAction.mockResolvedValue({ ok: true });
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={onDone} />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    submitForm();

    await vi.waitFor(() => expect(renameBatchAction).toHaveBeenCalledOnce());
    const [id, formData] = renameBatchAction.mock.calls[0]!;
    expect(id).toBe("batch-1");
    expect((formData as FormData).get("name")).toBe("Renamed");

    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("shows the duplicate-name error in a banner and stays open", async () => {
    renameBatchAction.mockResolvedValue({
      ok: false,
      duplicate: true,
      error: 'A batch named "Renamed" already exists.',
    });
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Renamed" },
    });
    // Move focus off the name field (it autofocuses on mount) so the assertion
    // below genuinely verifies the dialog returns focus to it on a duplicate.
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    expect(cancel).toHaveFocus();
    submitForm();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/already exists/i);
    expect(dialogEl().hasAttribute("open")).toBe(true);
    // Duplicate is a field-level problem: name marked invalid and focused.
    const nameInput = screen.getByLabelText("Name");
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    // Focus is returned from an effect once the field re-enables (it's disabled
    // while the rename is in flight), so wait for it rather than asserting
    // synchronously.
    await waitFor(() => expect(nameInput).toHaveFocus());
    // Editing clears the invalid marker.
    fireEvent.change(nameInput, { target: { value: "Renamed again" } });
    expect(nameInput).not.toHaveAttribute("aria-invalid");
  });

  it("re-prefills the name for a different batch and drops the old edit", () => {
    const { rerender } = render(
      <EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />,
    );

    // Edit the first batch's name without submitting.
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Changed by user" },
    });
    expect(screen.getByLabelText("Name")).toHaveValue("Changed by user");

    // Close, then reopen for a different batch (how the list drives it). The
    // body is keyed on batch.id, so the new id remounts it with fresh state.
    rerender(
      <EditBatchDialog batch={BATCH} open={false} onClose={vi.fn()} onDone={vi.fn()} />,
    );
    rerender(
      <EditBatchDialog
        batch={{ id: "batch-2", name: "Summer run" }}
        open
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    // Field re-prefills to the new batch's name; the prior edit doesn't survive.
    expect(screen.getByLabelText("Name")).toHaveValue("Summer run");
  });

  it("clears a prior field error when reopened for another batch", async () => {
    renameBatchAction.mockResolvedValue({
      ok: false,
      duplicate: true,
      error: 'A batch named "Renamed" already exists.',
    });
    const { rerender } = render(
      <EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />,
    );

    // Fail a rename so the banner shows and the name is flagged invalid.
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Renamed" } });
    submitForm();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");

    // Close, then reopen for a different batch. The key-based remount must not
    // carry the banner or the invalid marker into the new row's session.
    rerender(
      <EditBatchDialog batch={BATCH} open={false} onClose={vi.fn()} onDone={vi.fn()} />,
    );
    rerender(
      <EditBatchDialog
        batch={{ id: "batch-2", name: "Summer run" }}
        open
        onClose={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    expect(screen.queryByRole("alert")).toBeNull();
    const nameInput = screen.getByLabelText("Name");
    expect(nameInput).not.toHaveAttribute("aria-invalid");
    expect(nameInput).toHaveValue("Summer run");
  });

  it("shows a generic error banner on a non-duplicate failure", async () => {
    renameBatchAction.mockResolvedValue({
      ok: false,
      duplicate: false,
      error: "Couldn't rename the batch. Please try again.",
    });
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "X" } });
    submitForm();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn't rename the batch/i,
    );
  });

  it("calls onClose (without renaming) when Cancel is clicked", () => {
    const onClose = vi.fn();
    render(<EditBatchDialog batch={BATCH} open onClose={onClose} onDone={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onClose).toHaveBeenCalledOnce();
    expect(renameBatchAction).not.toHaveBeenCalled();
  });

  it("calls onClose on a backdrop click", () => {
    const onClose = vi.fn();
    render(<EditBatchDialog batch={BATCH} open onClose={onClose} onDone={vi.fn()} />);

    // A click whose target is the <dialog> itself is a backdrop click.
    fireEvent.click(dialogEl());

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("shows a pending label and disables Cancel while renaming is in flight", async () => {
    // Hold the action unresolved so the in-flight UI renders (an immediately
    // resolving mock never shows the pending state).
    let resolve!: (value: { ok: boolean }) => void;
    renameBatchAction.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const onDone = vi.fn();
    render(<EditBatchDialog batch={BATCH} open onClose={vi.fn()} onDone={onDone} />);

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "X" } });
    submitForm();

    const submit = await screen.findByRole("button", { name: /saving/i });
    expect(submit).toBeDisabled();
    // Busy like the "Download all" button: aria-busy + a spinning indicator.
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(submit.querySelector("svg.animate-spin")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    // The name field disables for the duration (like "Download all" disables).
    expect(screen.getByLabelText("Name")).toBeDisabled();

    resolve({ ok: true });
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("pins the dialog open while renaming (backdrop click is ignored)", async () => {
    // Hold the action unresolved so the in-flight UI persists through the click.
    let resolve!: (value: { ok: boolean }) => void;
    renameBatchAction.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    const onClose = vi.fn();
    const onDone = vi.fn();
    render(
      <EditBatchDialog batch={BATCH} open onClose={onClose} onDone={onDone} />,
    );

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "X" } });
    submitForm();

    // In flight: a stray backdrop click must NOT tear the rename down.
    await screen.findByRole("button", { name: /saving/i });
    fireEvent.click(dialogEl());
    expect(onClose).not.toHaveBeenCalled();
    expect(dialogEl().hasAttribute("open")).toBe(true);

    resolve({ ok: true });
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
  });

  it("renders no dialog content when closed", () => {
    render(
      <EditBatchDialog batch={null} open={false} onClose={vi.fn()} onDone={vi.fn()} />,
    );

    // The <dialog> element exists but is closed (no `open`) and has no form.
    expect(dialogEl().hasAttribute("open")).toBe(false);
    expect(document.querySelector("form")).toBeNull();
  });
});
