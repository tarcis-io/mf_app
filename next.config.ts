import type { NextConfig } from "next";

// Relative (not the `@/` alias): Next loads this config file before the tsconfig
// path alias is necessarily applied, and Firebase App Hosting's generated
// wrapper imports the compiled config too — a relative path resolves in both.
import { buildContentSecurityPolicy } from "./lib/content-security-policy";

// The CSP and its rationale live in `@/lib/content-security-policy` (see that
// module). It's emitted here at the framework layer so it covers the
// prerendered/CDN-cached pages `proxy.ts` never runs on. `dev` adds
// `'unsafe-eval'` in development only.
const isDev = process.env.NODE_ENV !== "production";

const CONTENT_SECURITY_POLICY = buildContentSecurityPolicy(isDev);

/** Static security headers applied to every response (via `headers()` below). */
const securityHeaders = [
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
  // Force HTTPS for two years, including subdomains, and allow preloading.
  // Safe on Cloud Run (always HTTPS at the edge). Only takes effect over HTTPS.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Legacy clickjacking protection; the CSP `frame-ancestors 'none'` above is
  // the modern equivalent for browsers that honor it.
  { key: "X-Frame-Options", value: "DENY" },
  // Don't leak full URLs (Auth.js endpoints can carry callback params) to
  // other origins.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Deny access to powerful features the app doesn't use. Only standardized
  // feature tokens are listed: `browsing-topics` is intentionally omitted — it's
  // a non-standard Chrome token that browsers log as "Unrecognized feature",
  // cluttering the console without reliably opting out of the Topics API.
  {
    key: "Permissions-Policy",
    value:
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), " +
      "accelerometer=(), gyroscope=(), magnetometer=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const nextConfig: NextConfig = {
  // Self-contained production server under `.next/standalone/`.
  output: "standalone",
  // Drop the `X-Powered-By: Next.js` header.
  poweredByHeader: false,
  // The only images are local SVGs the optimizer wouldn't process anyway;
  // disabling it avoids the runtime optimizer (pairs with `sharp: false` in
  // pnpm-workspace.yaml). Add `remotePatterns` if remote images are introduced.
  images: { unoptimized: true },
  // The "New batch" upload posts all five files in ONE Server Action body, over
  // Next's 1 MB default. Next buffers the whole body in memory and rejects it
  // with a generic 500 (before our action runs) once it exceeds this, so the cap
  // is bounded by instance memory, not a platform number (raise `--memory` for
  // large uploads; see DEPLOYMENT.md). The app guards the real total below this
  // at `MAX_BATCH_UPLOAD_BYTES` so oversized uploads fail fast with a message.
  // Bare literal: Next extracts this config by static analysis.
  experimental: {
    serverActions: {
      bodySizeLimit: "128mb",
    },
  },
  // Cache Components (`use cache`, Partial Prerendering); required for
  // `partialPrefetching`.
  cacheComponents: true,
  // `<Link prefetch>` prefetches only a route's static shell, not its data.
  partialPrefetching: true,
  // Apply the static security headers to every route. (`proxy.ts` sets none.)
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  // Strip `data-testid` from production builds (dev/test keep them). The drawer
  // backdrop is the only such hook in shipping markup — a role-less element the
  // tests can't reach otherwise; everything else is queried by role/text.
  compiler: {
    reactRemoveProperties: true,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
