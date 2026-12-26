"use client";

import ErrorPage from "@/components/ui/error-page";

/**
 * Generic error boundary for the route tree. Must be a Client Component (Next's
 * `error.tsx` convention).
 *
 * Next passes `{ error, reset }` but this uses neither: recovery is a plain "Back
 * to home" navigation (in `ErrorPage`), not `reset()` — a full navigation to `/`
 * is more reliable than re-rendering the same failed segment — and the message
 * is intentionally generic. (`error` is still reported to Next's error logging.)
 *
 * Does not catch errors from the root `app/layout.tsx`; that needs a
 * `global-error.tsx` (not added here).
 */
export default function Error() {
  return (
    <ErrorPage
      code={500}
      message="Something went wrong on our end. We're working to fix it."
    />
  );
}
