/**
 * Server-side client for `mf_service`, the FastAPI batch backend (see its README
 * for the full API contract). Server-only — it reads `MF_SERVICE_URL` and sends
 * the per-user header, so importing it into a Client Component would leak both
 * to the browser. `mf_service` has no counts endpoint, so callers derive totals
 * from `listBatches` + `summarizeBatches`.
 *
 * This is the module's public face: a barrel over the split parts, so callers
 * keep importing from `@/lib/mf-service`. Internals stay in their own files —
 * `client` (the shared `mfFetch` scaffold), `auth-token` (the Cloud Run OIDC
 * token), `types`, `errors`, and the endpoint groups `batches` / `files` /
 * `version`.
 *
 * Auth carries two independent identities: `X-User-Id` identifies the end user
 * to mf_service's logic (the caller's Google `sub`; see `@/auth`, which pins it
 * to a stable id so batches survive re-login), while a Google-signed OIDC token
 * authenticates *this service* to Cloud Run (see `auth-token`). The OIDC token
 * is minted from the metadata server in production only; local dev talks to an
 * unauthenticated mf_service, so no Google credentials are needed.
 *
 * Conventions shared by every call: `X-User-Id` scopes each batch to its owner
 * (sent on batch endpoints, omitted from `getServiceInfo`; mf_service returns
 * `422` if a batch call omits it); requests are uncached (`cache: "no-store"`)
 * and timeout-capped so a hung backend can't stall the render; non-2xx throws
 * (some statuses map to {@link DuplicateBatchNameError} / {@link BatchNotFoundError}).
 * Server→server, so the browser CSP `connect-src` doesn't govern them.
 */

export * from "./types";
export * from "./errors";
export * from "./batches";
export * from "./files";
export * from "./version";
