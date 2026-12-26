import type { ReactNode } from "react";

/**
 * One `<dt>/<dd>` info row inside a definition list: a muted label on the left,
 * a right-aligned value on the right. Shared by the About cards and the batch
 * detail card so the label/value layout can't drift between them. Must be
 * rendered inside a `<dl>`.
 */
export default function InfoRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-foreground/50">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}
