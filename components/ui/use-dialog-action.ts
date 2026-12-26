"use client";

import { useCallback, useContext, useEffect, useRef, useTransition } from "react";

import { DialogBusyContext } from "@/components/ui/dialog";

/**
 * Run a one-shot async action from inside a `Dialog` with the shared "in-flight"
 * UX the batch dialogs use: while it runs, `pending` is true — drive loading
 * labels and `disabled` on inputs/buttons off it — and the enclosing dialog is
 * pinned open, so a stray backdrop click or Escape can't tear the action down
 * (the guarantee `DownloadAllButton` has for its request, now shared by the
 * edit / delete / generate-report dialogs).
 *
 * `run(action)` is single-flight: a second activation in the same tick — before
 * React re-renders the now-disabled control — is dropped, so the action can't
 * fire twice (the same `inFlight` ref guard `DownloadAllButton` uses; the
 * `disabled`/`canSubmit` gates alone are a render behind and wouldn't catch it).
 * Pending is backed by `useTransition`, so a Server Action's `revalidatePath`
 * re-render batches with clearing pending — the behaviour the rename/delete
 * dialogs already depended on.
 *
 * Outside a `Dialog` the busy signal is a no-op (the context is `null`), so the
 * pending state and the guard still work on their own.
 */
export function useDialogAction(): {
  pending: boolean;
  run: (action: () => Promise<void>) => void;
} {
  const [pending, startTransition] = useTransition();
  // A ref as well as `pending`: a repeat activation in the same tick, before the
  // disabled control re-renders, still can't start a second run.
  const inFlight = useRef(false);
  const setBusy = useContext(DialogBusyContext);

  // Mirror pending into the dialog's busy state; always release it on unmount
  // (the body unmounts on close) so a dialog can't stay pinned past its action.
  useEffect(() => {
    setBusy?.(pending);
    return () => setBusy?.(false);
  }, [setBusy, pending]);

  const run = useCallback((action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    startTransition(async () => {
      try {
        await action();
      } finally {
        inFlight.current = false;
      }
    });
  }, []);

  return { pending, run };
}
