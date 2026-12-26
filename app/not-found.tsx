import ErrorPage from "@/components/ui/error-page";

/**
 * Root 404 page, for unmatched routes and any `notFound()` call. A Server
 * Component (no interactivity; the "Back to home" link lives in `ErrorPage`).
 *
 * Anonymous visitors to an unknown path are redirected to `/login` by the proxy
 * before this renders, so in practice it's seen by authenticated users and on
 * paths excluded from the proxy matcher.
 */
export default function NotFound() {
  return (
    <ErrorPage code={404} message="We can't find the page you're looking for." />
  );
}
