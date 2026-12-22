import type { ReactNode } from "react";

interface CardProps {
  /** Heading id; the `<section>` is `aria-labelledby` it (a labelled landmark). Must be unique on the page. */
  id: string;
  /** The card heading text. */
  title: ReactNode;
  /**
   * The heading icon, rendered in a 16px `text-primary` box — pass a bare icon
   * sized to fill it (e.g. `h-4 w-4`); it inherits the brand color via
   * `currentColor`. Decorative: it should be `aria-hidden`, since the title
   * names the card. (This convention covers every card icon below.)
   */
  icon: ReactNode;
  /** Optional content right of the heading (e.g. a "New" button). In the header, not the body, so it survives a failed body load. */
  actions?: ReactNode;
  /** Optional footer below the body (e.g. a "View all" link), always present regardless of the body's state. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * The shared card shell (home Batches card, Batches list, Settings, About): a
 * framed `<section>` with an icon + title heading, an optional right-aligned
 * `actions` slot, the body, and an optional `footer`. Single place the
 * frame/heading styling lives, so every card stays identical.
 */
export default function Card({
  id,
  title,
  icon,
  actions,
  footer,
  children,
}: CardProps) {
  return (
    <section
      aria-labelledby={id}
      className="w-full rounded-xl border border-foreground/[.08] bg-background p-6 text-left shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <h2
          id={id}
          className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
        >
          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-primary">
            {icon}
          </span>
          {title}
        </h2>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
      {footer}
    </section>
  );
}
