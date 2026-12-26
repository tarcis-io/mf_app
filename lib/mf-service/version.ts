/**
 * The mf_service identity endpoint (`GET /version`), shown on the About page.
 * Not per-user — it sends no `X-User-Id`.
 */

import { mfFetch, ACCEPT_JSON } from "./client";
import { type ServiceInfo } from "./types";

/**
 * Fetch mf_service's identity/versions via `GET /version`. Not per-user (no
 * `X-User-Id`). Throws if the body lacks the `version`/`engine_version` strings.
 */
export async function getServiceInfo(): Promise<ServiceInfo> {
  // No `userId` → no `X-User-Id` header: /version is service identity, not
  // per-user.
  const response = await mfFetch("/version", { headers: ACCEPT_JSON });

  if (!response.ok) {
    throw new Error(
      `mf_service GET /version failed: ${response.status} ${response.statusText}`,
    );
  }

  // Guard the shape so a 2xx that isn't the expected object (proxy HTML, or an
  // older service) doesn't surface wrong strings on the About card.
  const body: unknown = await response.json();
  if (
    typeof body !== "object" ||
    body === null ||
    typeof (body as Record<string, unknown>).version !== "string" ||
    typeof (body as Record<string, unknown>).engine_version !== "string"
  ) {
    throw new Error(
      "mf_service GET /version returned an unexpected body (missing version/engine_version)",
    );
  }

  return body as ServiceInfo;
}
