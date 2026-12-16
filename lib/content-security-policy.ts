/**
 * The app's Content-Security-Policy — the canonical home for the policy and its
 * rationale. It lives here, not in `next.config.ts`, because Firebase App
 * Hosting's deploy-time wrapper re-exports only the `default` config (dropping
 * named exports), and because a pure exported function is unit-testable
 * (`content-security-policy.test.ts`) whereas `next.config.ts` isn't.
 *
 * The CSP is STATIC (no per-request nonce) so it applies to the prerendered,
 * CDN-cached pages PPR emits. A nonce was tried and fails here: it can't match
 * the nonce baked into cached HTML, and Next emits an unbounded set of inline
 * streaming scripts (`self.__next_f.push(...)`) no hash list can enumerate. Hence
 * `script-src 'unsafe-inline'` — a deliberate trade-off; the other directives
 * stay strict (clickjacking, base-tag, object, cross-origin forms all locked).
 *
 * Non-obvious directives:
 *   - `script-src`: `'unsafe-eval'` is DEV ONLY (React's dev build needs it;
 *     gated out of prod).
 *   - `connect-src`: allows `https://storage.googleapis.com` for the browser's
 *     direct-to-storage batch uploads. (mf_service is called server-side, which
 *     the browser CSP never governs — no mf_service origin needed here.)
 *   - `form-action`: allows Google's OAuth endpoint for the sign-in POST.
 */

/**
 * Build the CSP header value. Pure (so a test can assert the directives). `dev`
 * adds `'unsafe-eval'` to `script-src` only; callers pass it from `NODE_ENV`.
 */
export function buildContentSecurityPolicy(dev: boolean): string {
  return [
    `default-src 'self'`,
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src 'self' https://storage.googleapis.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self' https://accounts.google.com`,
    `frame-ancestors 'none'`,
    `frame-src 'none'`,
    `upgrade-insecure-requests`,
  ].join("; ");
}
