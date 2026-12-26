/**
 * Service-to-service auth for mf_service on Cloud Run. In production this mints a
 * Google-signed OIDC token from the metadata server (cached per audience until
 * shortly before it expires) and returns it as a Bearer header; outside
 * production it returns `{}` (local mf_service is unauthenticated). This is the
 * second identity on every call — distinct from the per-user `X-User-Id` the
 * request layer adds. Depends on nothing else in the client, so `client` can
 * build on it without a cycle.
 */

import { connection } from "next/server";

/**
 * How long (ms) to wait for mf_service (and the metadata server) before aborting
 * — without it a hung backend would stall the render until the platform's own
 * timeout. On abort the fetch rejects with a `TimeoutError`, handled like any
 * other failure. Shared with the request layer (`client`).
 */
export const REQUEST_TIMEOUT_MS = 5000;

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

/**
 * Cloud Run metadata endpoint that mints an OIDC token for the attached service
 * account. `?audience=` sets `aud`; `format=full` adds the SA email/project
 * claims. The `Metadata-Flavor: Google` header is mandatory (an SSRF guard — the
 * server rejects requests without it). Reachable only on Google compute, which
 * is why minting is prod-only; a plain fetch keeps this dependency-free.
 */
const METADATA_IDENTITY_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity";
const METADATA_HEADER = { "Metadata-Flavor": "Google" } as const;

/** Refresh this long before a token's real `exp` so it never races the clock (~1h tokens). */
const TOKEN_REFRESH_SKEW_MS = 5 * 60 * 1000;

/** Conservative cache lifetime used only when a token's `exp` can't be parsed. */
const TOKEN_FALLBACK_TTL_MS = 10 * 60 * 1000;

/** A cached token and the epoch-ms moment it should be refreshed at. */
interface CachedToken {
  token: string;
  /** The real `exp` minus {@link TOKEN_REFRESH_SKEW_MS}. */
  refreshAt: number;
}

/** Per-audience token cache, so we don't hit the metadata server every request. */
const tokenCache = new Map<string, CachedToken>();

/** In-flight fetches per audience, so concurrent misses share one request. */
const inFlight = new Map<string, Promise<string>>();

/**
 * Read a JWT's `exp` (unverified — it came straight from the metadata server) to
 * compute the refresh deadline in epoch ms, or `null` if it isn't a parseable
 * JWT with a numeric `exp`.
 */
function refreshDeadlineFromToken(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    // Base64url → JSON (restore url-safe chars for `atob`).
    const payloadJson = atob(parts[1]!.replace(/-/g, "+").replace(/_/g, "/"));
    const payload: unknown = JSON.parse(payloadJson);
    const exp =
      typeof payload === "object" &&
      payload !== null &&
      typeof (payload as { exp?: unknown }).exp === "number"
        ? (payload as { exp: number }).exp
        : null;
    if (exp === null) return null;
    return exp * 1000 - TOKEN_REFRESH_SKEW_MS;
  } catch {
    return null;
  }
}

/**
 * Fetch a fresh ID token for `audience` from the metadata server, capped at
 * {@link REQUEST_TIMEOUT_MS}. Throws on a non-2xx response or an empty body.
 */
async function fetchIdTokenFromMetadata(audience: string): Promise<string> {
  const url = `${METADATA_IDENTITY_URL}?audience=${encodeURIComponent(
    audience,
  )}&format=full`;

  const response = await fetch(url, {
    headers: METADATA_HEADER,
    cache: "no-store",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(
      `metadata server returned ${response.status} ${response.statusText}`,
    );
  }

  const token = (await response.text()).trim();
  if (token === "") {
    throw new Error("metadata server returned an empty token");
  }
  return token;
}

/**
 * Return a valid ID token for `audience`, from cache when fresh, otherwise
 * fetched from the metadata server and cached until shortly before it expires.
 * Concurrent misses share one in-flight request.
 */
async function getIdToken(audience: string): Promise<string> {
  const cached = tokenCache.get(audience);
  if (cached && Date.now() < cached.refreshAt) {
    return cached.token;
  }

  const existing = inFlight.get(audience);
  if (existing) return existing;

  const request = (async () => {
    try {
      const token = await fetchIdTokenFromMetadata(audience);
      const refreshAt =
        refreshDeadlineFromToken(token) ?? Date.now() + TOKEN_FALLBACK_TTL_MS;
      tokenCache.set(audience, { token, refreshAt });
      return token;
    } finally {
      inFlight.delete(audience);
    }
  })();
  inFlight.set(audience, request);
  return request;
}

/**
 * Auth headers for an mf_service call. Outside production: `{}` (local
 * mf_service is unauthenticated). In production: a Bearer header with a
 * Google-signed OIDC token for `audience` (the base URL Cloud Run validates).
 * Fails loudly if the token can't be obtained — better than sending a request
 * Cloud Run would 401 anyway — with the error wrapped for diagnosability.
 *
 * @param audience OIDC audience — the resolved mf_service base URL (`baseUrl`).
 */
export async function authHeaders(
  audience: string,
): Promise<Record<string, string>> {
  if (!isProduction()) return {};

  // The token cache reads the wall clock (`Date.now()`, to expire ~1h OIDC
  // tokens). Under Cache Components that's an "unstable value" and throws during
  // a prerender (`Date.now() while prerendering`, digest HANGING_PROMISE_REJECTION
  // — seen on `/about`'s `getServiceInfo`). `connection()` marks this work as
  // request-time: it stalls the prerender cleanly here (the caller's Suspense
  // fallback shows, then the real value streams in) and allows the clock read at
  // request time. Only on the production path — the one that mints tokens — so
  // local dev is unaffected. Every caller runs in a request scope (Server
  // Component/Action/Route Handler), where `connection()` is valid.
  await connection();

  try {
    const token = await getIdToken(audience);
    return { Authorization: `Bearer ${token}` };
  } catch (error) {
    throw new Error(
      `Failed to obtain a Google ID token for mf_service (audience ${audience}). ` +
        `On Cloud Run, ensure the service runs with a service account that has ` +
        `the Cloud Run Invoker role on mf_service, and that the metadata server ` +
        `is reachable (see DEPLOYMENT.md).`,
      { cause: error },
    );
  }
}
