import { NextResponse } from "next/server";

import { auth, authorized } from "@/auth";

/**
 * Route-protection proxy (Next 16 middleware): runs the shared `authorized`
 * gatekeeper on every matched request and enforces its decision. It sets no
 * headers — the CSP is static in `next.config.ts` so it also covers the
 * prerendered/CDN-cached responses this matcher never runs on.
 */
export default auth((req) => {
  // Re-run the shared gatekeeper against `req.auth`, and enforce every outcome
  // *here*: once a middleware function is supplied, Auth.js stops acting on the
  // callback's own boolean, so a bare `false` would otherwise let the request
  // through (see the regression guard in `proxy.test.ts`).
  const decision = authorized({
    auth: req.auth,
    request: req,
  } as Parameters<typeof authorized>[0]);

  // `/login` while authenticated → the callback returns a redirect Response.
  if (decision instanceof Response) {
    return decision;
  }

  // Protected route while anonymous → sign-in. The original destination isn't
  // preserved; sign-in always lands on `/` (see `app/login/page.tsx`).
  if (!decision) {
    const signInUrl = req.nextUrl.clone();
    signInUrl.pathname = "/login";
    signInUrl.search = "";
    return NextResponse.redirect(signInUrl);
  }

  // Allowed through unchanged.
  return NextResponse.next();
});

export const config = {
  /**
   * Run the proxy on all routes except `/api/auth/*` (the OAuth endpoints),
   * `/_next/static/*`, `/_next/image/*`, and any path with a file extension (the
   * `…\.[^/]+$` clause — so favicon/icons/logo and future assets like robots.txt
   * skip auth by convention, not a hardcoded list). App Router pages are
   * extensionless, so don't give a protected route a file extension.
   *
   * Keep the pattern a bare inline string literal: Next extracts `config` by
   * static AST analysis and silently drops a matcher built from a referenced
   * constant (running the proxy on *every* route). It's re-exported below as
   * `MATCHER_PATTERN` for unit testing.
   */
  matcher: ["/((?!api/auth|_next/static|_next/image|[^?]*\\.[^?/]+$).*)"],
};

/**
 * The matcher pattern re-exported (read back from `config`, not duplicated) so
 * `proxy.test.ts` asserts the literal the framework actually uses. The check
 * keeps the export typed `string` and fails loudly if the matcher is emptied.
 */
const [matcherPattern] = config.matcher;
if (matcherPattern === undefined) {
  throw new Error("proxy config.matcher must contain at least one pattern");
}
export const MATCHER_PATTERN: string = matcherPattern;
