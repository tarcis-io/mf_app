/**
 * Shared Tailwind class fragments for the app's button/link treatments, so the
 * drift-prone parts — border, hover, and focus-ring tokens — live in exactly one
 * place instead of being retyped at each call site. These are *surface*
 * fragments, not whole components: each site composes one with its own layout
 * (size, shape, `flex`/`inline-flex`, gaps) so a card link, a dialog button, and
 * the error page's pill can share the look without being forced into one shape.
 *
 * Plain string constants (no runtime data, no `"use client"`), so they're safe
 * to import from Server or Client Components alike.
 */

/**
 * The "secondary"/low-emphasis treatment: a hairline border that darkens on
 * hover, a faint hover wash, muted text that strengthens on hover, and the
 * standard primary focus ring. Used by the dialog Cancel button
 * (`dialog-parts`), the "View all batches" / "Download all" links, the detail
 * page's Edit button, and the error page's "Back to home" link. Compose with
 * per-site layout, e.g.:
 *
 *   `inline-flex h-10 items-center justify-center rounded-lg px-4 ${SECONDARY_SURFACE}`
 */
export const SECONDARY_SURFACE =
  "border border-foreground/15 text-foreground/80 outline-none transition-colors " +
  "hover:border-foreground/25 hover:bg-foreground/[.04] hover:text-foreground " +
  "focus-visible:ring-2 focus-visible:ring-primary";

/**
 * The shared inline-link treatment: a brand-colored hover with an underline
 * (offset so it doesn't crowd the text). Used by the About page's external and
 * mailto links and the login footer's mailto. It intentionally carries NO color
 * or focus-ring token — each site sets its own (the About links are
 * `text-foreground/80` with a focus ring; the login footer is the quieter
 * `text-foreground/60`) — so the hover/underline behaviour is shared without
 * forcing one palette. Compose as e.g. `font-medium text-foreground/80 … ${LINK_SURFACE}`.
 */
export const LINK_SURFACE =
  "underline-offset-4 transition-colors hover:text-primary hover:underline";
