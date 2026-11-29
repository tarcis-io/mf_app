"use client";

import { type ReactNode } from "react";

/**
 * Presentational building blocks shared by the three batch dialogs (new / edit /
 * delete), so their footer, buttons, and error banner stay visually and
 * behaviourally identical instead of being copy-pasted into each. These own
 * markup and styling only — no form state, no data fetching — so each dialog
 * keeps its own logic and just composes these for the chrome.
 *
 * Paired with the shared `Dialog` shell (`@/components/dialog`): `Dialog`
 * provides the modal element, header, and backdrop/Escape behaviour; these
 * provide the body-level controls the dialogs were otherwise duplicating.
 */

/**
 * The actions row pinned to the bottom of a dialog: a top border and
 * right-aligned buttons with consistent spacing. Children are the buttons
 * (typically a {@link SecondaryButton} plus a primary/{@link DangerButton}).
 */
export function DialogFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-end gap-3 border-t border-foreground/[.08] px-6 py-4">
      {children}
    </div>
  );
}

/**
 * The secondary/"Cancel" action every dialog has: a bordered, low-emphasis
 * button. Always `type="button"` (it never submits a form — the dialogs drive
 * submission from the primary button / form submit), and disabled while a
 * request is in flight so the dialog can't be dismissed out from under it.
 */
export function SecondaryButton({
  onClick,
  disabled = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-foreground/15 px-4 text-sm font-medium text-foreground/80 outline-none transition-colors hover:border-foreground/25 hover:bg-foreground/[.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
    >
      {children}
    </button>
  );
}

/**
 * The primary (affirmative) action, styled in the brand colour. Used by the
 * new/edit dialogs as the form's submit button, so it defaults to
 * `type="submit"`; callers that trigger an action imperatively can pass
 * `type="button"`.
 */
export function PrimaryButton({
  type = "submit",
  onClick,
  disabled = false,
  children,
}: {
  type?: "submit" | "button";
  onClick?: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-background outline-none transition-colors hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
    >
      {children}
    </button>
  );
}

/**
 * The destructive action (e.g. confirm delete), styled in the danger colour.
 * Triggered imperatively rather than via form submit, so it's `type="button"`
 * and takes an `onClick`.
 */
export function DangerButton({
  onClick,
  disabled = false,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-danger-strong px-4 text-sm font-medium text-white outline-none transition-colors hover:bg-danger-text focus-visible:ring-2 focus-visible:ring-danger-strong disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
    >
      {children}
    </button>
  );
}

/**
 * The inline error banner shown at the top of a dialog body on a failed action.
 * Carries `role="alert"` so assistive tech announces it when it appears. An
 * optional `id` lets a form/field associate it via `aria-describedby` (the
 * new/edit dialogs do this; the delete dialog has no field to tie it to).
 */
export function ErrorBanner({
  id,
  children,
}: {
  id?: string;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      role="alert"
      className="rounded-lg border border-danger/30 bg-danger/[.08] px-3 py-2 text-sm text-danger-text"
    >
      {children}
    </p>
  );
}
