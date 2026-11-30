/**
 * Runtime validation of required environment variables — turns a missing var
 * from a confusing first-sign-in failure into an explicit error at server start.
 * DEPLOYMENT.md is the authoritative list of what's required where; the checks
 * below must stay in sync with it.
 *
 * Skipped during `next build` (detected via `NEXT_PHASE`): the build only
 * compiles/prerenders, and the real secrets are injected at deploy, not build.
 */

/**
 * A single environment-variable requirement. `describe` is kept per-check so
 * each failure carries its own guidance (e.g. the `UntrustedHost` context for
 * `AUTH_TRUST_HOST`), not a generic "is missing".
 */
interface EnvCheck {
  name: string;
  validate: (value: string | undefined) => boolean;
  describe: (value: string | undefined) => string;
}

/** Present and non-empty (after trimming). The baseline for a required var. */
function isNonEmpty(value: string | undefined): boolean {
  return value !== undefined && value.trim() !== "";
}

/** Render a value for error messages: `undefined` unquoted, otherwise quoted. */
function show(value: string | undefined): string {
  return value === undefined ? "undefined" : `"${value}"`;
}

/** Values accepted as "on" for `AUTH_TRUST_HOST` (`"false"`/`"0"` break sign-in). */
const TRUTHY = new Set(["true", "1"]);

/**
 * Whether the dev-only Credentials login is enabled — a one-click fake sign-in
 * for browsing the authed pages locally without Google. Double-gated so it can
 * never be active in a deploy: `NODE_ENV !== "production"` (the Docker image
 * sets production) AND an explicit `AUTH_DEV_LOGIN === "true"` opt-in. Exported
 * so `@/auth` and the login page share the exact same gate.
 */
export function isDevLoginEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.AUTH_DEV_LOGIN === "true"
  );
}

/** The session-signing secret, required everywhere (dev login still signs a JWT). */
const AUTH_SECRET_REQUIRED: EnvCheck = {
  name: "AUTH_SECRET",
  validate: isNonEmpty,
  describe: () => `AUTH_SECRET is required but missing or empty.`,
};

/**
 * Google OAuth credentials — required whenever Google is a usable provider, i.e.
 * always except when dev login is enabled (then Google isn't needed to sign in).
 */
const GOOGLE_CREDENTIALS_REQUIRED: EnvCheck[] = [
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
].map((name) => ({
  name,
  validate: isNonEmpty,
  describe: () => `${name} is required but missing or empty.`,
}));

/**
 * Variables required only in production (the code's enforcement of the contract
 * documented in DEPLOYMENT.md). Note `AUTH_TRUST_HOST` checks the *value*, not
 * just presence: `AUTH_TRUST_HOST=false` passes a presence check yet still
 * breaks sign-in with `UntrustedHost` behind a proxy — the most common
 * works-locally-breaks-in-prod failure. The per-check `describe` strings carry
 * the rest. All three are inferred/optional locally.
 */
const PRODUCTION_REQUIRED: EnvCheck[] = [
  {
    name: "AUTH_URL",
    validate: isNonEmpty,
    describe: () =>
      `AUTH_URL is required in production but missing or empty. Set it to the ` +
      `deployed public origin (e.g. https://mf-app-xxxxx.a.run.app).`,
  },
  {
    name: "AUTH_TRUST_HOST",
    validate: (value) => {
      const normalized = value?.trim().toLowerCase();
      return normalized !== undefined && TRUTHY.has(normalized);
    },
    describe: (value) =>
      `AUTH_TRUST_HOST must be set to "true" in production (got ${show(value)}). ` +
      `Behind a reverse proxy (e.g. Cloud Run), Auth.js otherwise rejects ` +
      `requests with "UntrustedHost" at sign-in.`,
  },
  {
    name: "MF_SERVICE_URL",
    validate: isNonEmpty,
    describe: () =>
      `MF_SERVICE_URL is required in production but missing or empty. Set it to ` +
      `the base URL of mf_service (e.g. https://mf-service-xxxxx.a.run.app); ` +
      `the app calls it server-side for batch data.`,
  },
];

/** True during `next build` (static analysis / prerender), where secrets are absent. */
function isBuildPhase(): boolean {
  return process.env.NEXT_PHASE === "phase-production-build";
}

/**
 * Validate every required var in one pass, throwing a single error listing *all*
 * problems at once (not one per restart). Called once at module load from
 * `@/auth`.
 */
export function validateEnv(): void {
  if (isBuildPhase()) return;

  const checks = [
    AUTH_SECRET_REQUIRED,
    // Google creds aren't needed when dev login is on (and dev login can't be on
    // in production, so this never relaxes the prod contract).
    ...(isDevLoginEnabled() ? [] : GOOGLE_CREDENTIALS_REQUIRED),
    ...(process.env.NODE_ENV === "production" ? PRODUCTION_REQUIRED : []),
  ];

  const problems = checks
    .filter((check) => !check.validate(process.env[check.name]))
    .map((check) => check.describe(process.env[check.name]));

  if (problems.length > 0) {
    throw new Error(
      `Invalid environment configuration:\n` +
        problems.map((p) => `  - ${p}`).join("\n") +
        `\n\nCopy .env.example to .env.local and fill them in for local dev, ` +
        `or inject them at deploy time (see DEPLOYMENT.md). ` +
        `Generate AUTH_SECRET with: npx auth secret`,
    );
  }
}
