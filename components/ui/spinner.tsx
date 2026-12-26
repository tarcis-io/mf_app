/**
 * A small spinning arc shown inside a button while its action is in flight — the
 * shared loading indicator for the "Download all" button and the batch dialogs'
 * submit/confirm buttons, so they look identical. Decorative (the button carries
 * `aria-busy` and its own label), hence `aria-hidden`; honours reduced-motion by
 * not animating. Inherits the button's text colour via `currentColor`.
 */
export default function Spinner() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className="h-4 w-4 animate-spin motion-reduce:animate-none"
    >
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}
