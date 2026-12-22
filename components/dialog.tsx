"use client";

import {
  createContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

/**
 * Lets a dialog body pin the dialog open while an async action runs, without the
 * parent having to thread a flag down through `dismissable`: the body signals
 * busy (via {@link useDialogAction}) and the backdrop/Escape dismissal is
 * suppressed until it clears. `null` outside a `Dialog`, so the hook no-ops
 * there (e.g. `DownloadAllButton`, which isn't in a dialog).
 */
export const DialogBusyContext = createContext<
  ((busy: boolean) => void) | null
>(null);

interface DialogProps {
  /** Whether the dialog is shown. Controlled by the parent. */
  open: boolean;
  /**
   * Called when the dialog requests to close (backdrop click, Escape, native
   * close). The parent flips its own `open` to false — the dialog never closes
   * itself behind the parent's back.
   */
  onClose: () => void;
  /** Accessible title, rendered as the header `<h2>`. */
  title: ReactNode;
  /**
   * Whether the user can dismiss the dialog by clicking the backdrop or pressing
   * Escape (default `true`). Set `false` to pin it open while a non-interruptible
   * operation runs (e.g. the batch upload in progress), so a stray click can't
   * tear down the flow; the body still closes it explicitly via its own actions.
   *
   * A body that runs a one-shot async action can pin it dynamically instead —
   * without the parent threading a flag — by signalling busy through
   * {@link useDialogAction}; while busy the dialog is non-dismissable regardless
   * of this prop.
   */
  dismissable?: boolean;
  /** The dialog body (form, confirmation copy, …), below the header. */
  children: ReactNode;
}

/**
 * A modal dialog on the platform `<dialog>` element, shared by the batches
 * dialogs (new / edit / delete). `showModal()` gives a backdrop, focus trapping,
 * and Escape-to-close for free; this component adds the two non-automatic bits:
 * closing on a backdrop click, and syncing the parent's `open` back when the
 * platform closes the dialog (Escape).
 *
 * Controlled: the parent owns `open` and reacts to `onClose`. Children are
 * always rendered (the element is just hidden when closed). A feature dialog
 * that wants a fresh body per open gates its own children on `open` (see
 * `NewBatchDialog` / `EditBatchDialog`); one whose body stays mounted (e.g.
 * `DeleteBatchDialog`) resets its transient state on close instead.
 */
export default function Dialog({
  open,
  onClose,
  title,
  dismissable = true,
  children,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // A body can pin the dialog open while an async action runs (see
  // DialogBusyContext). Busy overrides the `dismissable` prop: either one being
  // "don't dismiss" wins.
  const [busy, setBusy] = useState(false);
  const canDismiss = dismissable && !busy;

  // Drive the native element from `open`. `showModal()`/`close()` are guarded
  // against the element's current state so re-renders don't re-open/double-close.
  //
  // Initial focus: the form dialogs' name input carries React's `autoFocus`, so
  // React focuses it when the body mounts (the feature dialogs mount their body
  // only while open). In a real browser `showModal()`'s focusing steps would
  // also honor a descendant's `autofocus`; under jsdom they don't, so the
  // observable focus behavior rests on React's `autoFocus`, not on `showModal()`.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // When the platform closes the dialog, notify the parent so its `open`
  // follows. Guarded against firing when `open` is already false. When it can't
  // be dismissed (prop or busy), Escape must NOT close it: the platform fires
  // `close` anyway, so re-open it instead of propagating to the parent.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onNativeClose = () => {
      if (!open) return;
      if (canDismiss) {
        onClose();
      } else if (!dialog.open) {
        dialog.showModal();
      }
    };
    dialog.addEventListener("close", onNativeClose);
    return () => dialog.removeEventListener("close", onNativeClose);
  }, [open, onClose, canDismiss]);

  // A click targeting the <dialog> itself is a backdrop click (the backdrop is a
  // pseudo-element under `showModal()`); a click on inner content is not. So
  // this closes on the backdrop only — and only when it can be dismissed.
  const onDialogClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (canDismiss && event.target === dialogRef.current) onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      onClick={onDialogClick}
      aria-labelledby={titleId}
      // `backdrop:bg-black/50`: a fixed dark scrim (matches the drawer backdrop
      // in `app-shell.tsx`, where the dark-mode reasoning is explained).
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-xl bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50"
    >
      {/* Inner wrapper: clicks here must NOT close (only backdrop clicks do),
          which holds because this isn't the <dialog> itself. */}
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-foreground/[.08] px-6 py-4">
          <h2
            id={titleId}
            className="text-base font-semibold tracking-tight text-foreground"
          >
            {title}
          </h2>
        </div>
        <DialogBusyContext.Provider value={setBusy}>
          {children}
        </DialogBusyContext.Provider>
      </div>
    </dialog>
  );
}
