import type { ReactNode } from "react";

/**
 * A bordered box with a small title on its top border — the inner "card" look
 * shared by the New-batch dialog's file groups and the Annotations charts. A
 * `<fieldset>` so the title is its `<legend>` (rendered on the border) and the
 * box is announced as a labelled group.
 */
export default function TitledFieldset({
  title,
  children,
  className = "",
}: {
  title: ReactNode;
  children: ReactNode;
  /** Extra classes for the fieldset (e.g. `min-w-0` when it's a grid item). */
  className?: string;
}) {
  return (
    <fieldset
      className={`flex flex-col gap-3 rounded-xl border border-foreground/[.12] p-4 ${className}`}
    >
      <legend className="px-1 text-xs font-semibold tracking-tight text-foreground/70">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}
