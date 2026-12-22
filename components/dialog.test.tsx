import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useContext, useEffect, useState } from "react";

import Dialog, { DialogBusyContext } from "./dialog";

// Note: jsdom lacks <dialog>.showModal()/close(); the polyfill the Dialog needs
// is installed globally in vitest.setup.ts.

function dialogEl(): HTMLDialogElement {
  return document.querySelector("dialog") as HTMLDialogElement;
}

/**
 * Controlled harness: owns `open` the way the real callers (new/edit/delete
 * dialogs) do, so the component is exercised as it ships. `onClose` flips the
 * state to closed and is also a spy so tests can assert it fired.
 */
function Harness({
  initialOpen = true,
  dismissable,
  onCloseSpy,
}: {
  initialOpen?: boolean;
  dismissable?: boolean;
  onCloseSpy?: () => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <Dialog
      open={open}
      onClose={() => {
        onCloseSpy?.();
        setOpen(false);
      }}
      title="Test dialog"
      dismissable={dismissable}
    >
      <div>
        <button type="button">Inside</button>
      </div>
    </Dialog>
  );
}

/**
 * A dialog body that signals busy through DialogBusyContext (the way
 * useDialogAction does while an action is in flight), so the Dialog's
 * body-driven pinning can be exercised without a real async action.
 */
function BusyBody({ busy }: { busy: boolean }) {
  const setBusy = useContext(DialogBusyContext);
  useEffect(() => {
    setBusy?.(busy);
  }, [setBusy, busy]);
  return <button type="button">Inside</button>;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Dialog", () => {
  it("renders its title and children and opens the native dialog when open", () => {
    render(<Harness />);

    expect(
      screen.getByRole("dialog", { name: "Test dialog" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inside" })).toBeInTheDocument();
    // showModal() (polyfilled) set the `open` attribute.
    expect(dialogEl().hasAttribute("open")).toBe(true);
  });

  it("does not open the native dialog when closed", () => {
    render(<Harness initialOpen={false} />);

    expect(dialogEl().hasAttribute("open")).toBe(false);
  });

  it("calls onClose when Escape triggers the native close event", () => {
    const onClose = vi.fn();
    render(<Harness onCloseSpy={onClose} />);

    // Escape on a modal <dialog> fires its `close` event; the polyfill models
    // that via close(). The component maps that to onClose.
    dialogEl().close();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose on a backdrop click (a click on the dialog element itself)", () => {
    const onClose = vi.fn();
    render(<Harness onCloseSpy={onClose} />);

    // A click whose target is the <dialog> element is a backdrop click.
    fireEvent.click(dialogEl());

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onClose when the inner content is clicked", () => {
    const onClose = vi.fn();
    render(<Harness onCloseSpy={onClose} />);

    // Clicking content inside the dialog must not close it (only the backdrop).
    fireEvent.click(screen.getByRole("button", { name: "Inside" }));

    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not re-fire onClose when the parent has already closed it", () => {
    // Guard against a double-close: once the parent sets open=false, the
    // component calls close() on the element, which dispatches `close` again —
    // that must NOT call onClose a second time (the handler guards on `open`).
    const onClose = vi.fn();
    render(<Harness onCloseSpy={onClose} />);

    // First close (e.g. backdrop) → parent flips open to false.
    fireEvent.click(dialogEl());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialogEl().hasAttribute("open")).toBe(false);

    // A further native close event must not notify the parent again.
    dialogEl().dispatchEvent(new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe("when not dismissable", () => {
    it("ignores a backdrop click (stays open, onClose not called)", () => {
      const onClose = vi.fn();
      render(<Harness dismissable={false} onCloseSpy={onClose} />);

      fireEvent.click(dialogEl());

      expect(onClose).not.toHaveBeenCalled();
      expect(dialogEl().hasAttribute("open")).toBe(true);
    });

    it("re-opens instead of closing when Escape fires the native close", () => {
      // The platform still fires `close` on Escape; a pinned dialog must re-open
      // rather than notify the parent, so the flow it guards can't be torn down.
      const onClose = vi.fn();
      render(<Harness dismissable={false} onCloseSpy={onClose} />);

      dialogEl().close();

      expect(onClose).not.toHaveBeenCalled();
      expect(dialogEl().hasAttribute("open")).toBe(true);
    });
  });

  describe("when a body signals busy", () => {
    // The body (via DialogBusyContext) pins an otherwise-dismissable dialog
    // while its action runs — the shared "can't be dismissed mid-flight"
    // guarantee the edit/delete/report dialogs get from useDialogAction.
    function BusyHarness({ onCloseSpy }: { onCloseSpy: () => void }) {
      const [open, setOpen] = useState(true);
      return (
        <Dialog
          open={open}
          onClose={() => {
            onCloseSpy();
            setOpen(false);
          }}
          title="Busy dialog"
        >
          <BusyBody busy />
        </Dialog>
      );
    }

    it("ignores a backdrop click (stays open, onClose not called)", () => {
      const onClose = vi.fn();
      render(<BusyHarness onCloseSpy={onClose} />);

      fireEvent.click(dialogEl());

      expect(onClose).not.toHaveBeenCalled();
      expect(dialogEl().hasAttribute("open")).toBe(true);
    });

    it("re-opens instead of closing when Escape fires the native close", () => {
      const onClose = vi.fn();
      render(<BusyHarness onCloseSpy={onClose} />);

      dialogEl().close();

      expect(onClose).not.toHaveBeenCalled();
      expect(dialogEl().hasAttribute("open")).toBe(true);
    });
  });

  it("moves focus to an autofocus descendant when opened", () => {
    // The feature dialogs (new/edit batch) rely on their name input's React
    // `autoFocus` to receive focus on open. Assert that contract directly on the
    // shared Dialog rather than only through those callers, and render the body
    // gated on `open` the way they do (the field must mount while open for
    // `autoFocus` to fire). See the focus note in dialog.tsx.
    function FocusHarness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Focus dialog">
            {open ? <input aria-label="Name" autoFocus /> : null}
          </Dialog>
        </>
      );
    }

    render(<FocusHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("reopens the native dialog after being closed (open toggled false→true)", () => {
    // Exercises the re-open guard (`open && !dialog.open → showModal()`): after a
    // close, flipping `open` back to true must re-open the element. The existing
    // double-close test only goes open→closed; this covers the return trip so a
    // regression in either branch of the effect's guard is caught.
    function ReopenHarness() {
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)}>
            Toggle
          </button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Reopen dialog">
            <span>Body</span>
          </Dialog>
        </>
      );
    }

    render(<ReopenHarness />);
    expect(dialogEl().hasAttribute("open")).toBe(true);

    // Close, then reopen via the parent.
    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(dialogEl().hasAttribute("open")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Toggle" }));
    expect(dialogEl().hasAttribute("open")).toBe(true);
  });
});
