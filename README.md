# mf_app

**MassFlow AI** — metabolomics batch processing, made simple.

`mf_app` is the browser-facing layer. It talks over HTTP to
[mf_service](https://github.com/tarcis-io/mf_service) (`mf_service`), a thin
FastAPI boundary over [mf_engine](https://github.com/tarcis-io/mf_engine)
(`mf_engine`), the core processing engine.

## Install

Requires **Node 26.x** and **pnpm 12.x** (enforced by `package.json` `engines`;
`.nvmrc` pins the Node version). With [nvm](https://github.com/nvm-sh/nvm): `nvm use`.
If you don't have pnpm, enable it via Corepack: `corepack enable`.

```bash
pnpm install
pnpm setup  # scaffold a ready-to-run .env.local
pnpm dev    # http://localhost:3000
```

`pnpm setup` runs this project's script (`scripts/generate-env.mjs`), not pnpm's
built-in PATH setup. It scaffolds a ready-to-run `.env.local` — a generated
`AUTH_SECRET` plus dev-login enabled, so `pnpm dev` boots with no Google setup —
and never overwrites an existing file. See
[Local dev without Google](#local-dev-without-google), or
[Google OAuth setup](#google-oauth-setup) for real sign-in.

## Authentication

`mf_app` authenticates users with [Auth.js](https://authjs.dev) (NextAuth v5)
using Google as the sole identity provider. Every route is protected by
default: unauthenticated visitors are redirected to `/login`, where
"Continue with Google" starts the OAuth flow and returns them to the home page
once signed in. Sessions are stateless, encrypted-cookie JWTs — there is no
database.

With no database adapter, the `jwt` callback pins each user's identity to their
Google `sub` (the stable OAuth `providerAccountId`) and sends it as `X-User-Id`
to scope their batches — otherwise Auth.js assigns a fresh id per sign-in and
batches appear to vanish on re-login. Operator caveat: a `sub` is per OAuth
client, so recreating `AUTH_GOOGLE_ID` detaches every user's existing batches.

### Google OAuth setup

1. In the [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
   create an **OAuth client ID** of type **Web application**.
2. Add this **Authorized redirect URI** (for local development):

   ```
   http://localhost:3000/api/auth/callback/google
   ```

3. Create `.env.local` and fill in the values. `pnpm setup` (from
   [Install](#install)) scaffolds it with a generated `AUTH_SECRET` — though it
   defaults to dev-login, so for real Google sign-in comment `AUTH_DEV_LOGIN`
   back out. Or copy the template by hand (`cp .env.example .env.local`) and
   generate the secret with `npx auth secret`. Either way, paste the two Google
   values from the step above:

   | Variable             | Description                                                                   |
   | -------------------- | ----------------------------------------------------------------------------- |
   | `AUTH_SECRET`        | Cookie/JWT encryption secret (`pnpm setup` fills this, or `npx auth secret`). |
   | `AUTH_GOOGLE_ID`     | OAuth client ID from the step above.                                          |
   | `AUTH_GOOGLE_SECRET` | OAuth client secret from the step above.                                      |

`.env.local` is git-ignored; only `.env.example` (with empty placeholders) is
committed.

`AUTH_SECRET` is required in every environment; `AUTH_GOOGLE_ID` and
`AUTH_GOOGLE_SECRET` are required too **unless** the dev-only login is enabled
(see [Local dev without Google](#local-dev-without-google) below). The app
**fails fast at startup** if a required variable is missing (see `env.ts`).
Production adds a few more required variables (`AUTH_URL`, `AUTH_TRUST_HOST`,
`MF_SERVICE_URL`); [`DEPLOYMENT.md`](./DEPLOYMENT.md) is the source of truth for
the full contract.

### Local dev without Google

To click through the authenticated pages without setting up Google OAuth, enable
the dev-only login. In `.env.local` set just:

```bash
AUTH_SECRET=...  # still needed to sign the session (npx auth secret)
AUTH_DEV_LOGIN=true
```

The login page then shows a **"Continue as dev user"** button that signs you in
as a fake user (no Google, no `AUTH_GOOGLE_ID`/`AUTH_GOOGLE_SECRET` needed). This
is **ignored when `NODE_ENV=production`** (as the Docker image sets), so it can
never weaken the deployed app. `mf_service` is independent: if `MF_SERVICE_URL`
is unset the Batches card just shows its error state and everything else works.

If you'd rather verify pages without a browser session at all, the test suite
([Development](#development)) renders every page with auth and `mf_service`
stubbed — no services or secrets required.

## Run

`pnpm dev` (see [Install](#install)) runs the dev server with hot reload. For a
production build:

```bash
pnpm build  # production build
pnpm start  # run the production build
```

## Deployment

`mf_app` ships with a `Dockerfile` (multi-stage, Next.js standalone output)
and is set up to run on **Google Cloud Run**. See **[`DEPLOYMENT.md`](./DEPLOYMENT.md)**
for the full guide: building the image, the required production environment
variables (`AUTH_URL`, `AUTH_TRUST_HOST`, secrets via Secret Manager), the
Google OAuth redirect-URI setup, and troubleshooting.

## Security

Every response carries hardening headers — a **Content-Security-Policy** plus
`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, and
`X-DNS-Prefetch-Control` — all static and all from `next.config.ts` (`proxy.ts`
handles only auth). The CSP is static (no per-request nonce) so it works with
Partial Prerendering and a CDN; `connect-src` allows `https://storage.googleapis.com`
for the browser's direct-to-storage uploads (see [Backend](#backend)). The
canonical policy and its full directive-by-directive rationale live next to the
code in **`lib/content-security-policy.ts`**.

**Service-to-service calls.** In production, every request to `mf_service` also
carries a Google-signed OIDC ID token (separate from the per-user `X-User-Id`)
so `mf_service` can run privately; it's skipped outside production, so local dev
needs no Google credentials. Full flow and the `roles/run.invoker` grant:
`lib/mf-service/auth-token.ts` and
[`DEPLOYMENT.md`](./DEPLOYMENT.md#service-to-service-authentication).

## Pages

| Path            | Description                                               | Access        |
| --------------- | --------------------------------------------------------- | ------------- |
| `/api/auth/*`   | Auth.js OAuth endpoints (sign in/out, callback, session). | Public        |
| `/login`        | Login page.                                               | Public        |
| `/`             | Home page.                                                | Authenticated |
| `/about`        | About page.                                               | Authenticated |
| `/batches`      | Batches page.                                             | Authenticated |
| `/batches/<id>` | Batch detail: status, results tables, files; edit/delete. | Authenticated |
| `/settings`     | Settings page.                                            | Authenticated |

All page routes except `/login` require an authenticated session; unauthenticated
requests are redirected to `/login` by the proxy (see
[Authentication](#authentication) and `proxy.ts`). Logged-in pages share a
common shell via the `LoggedInTemplate` component — see [Layout](#layout)
below.

The batch detail page's Files card also links to two **download proxy** Route
Handlers that stream a file (or a zip of all files) from `mf_service` back to the
browser — the browser can't call `mf_service` directly, since the `X-User-Id` and
production OIDC token are server-only (see [Backend](#backend)):

| Route                                | Description                            | Access        |
| ------------------------------------ | -------------------------------------- | ------------- |
| `/api/batches/<id>/files/<filename>` | Download one stored file.              | Authenticated |
| `/api/batches/<id>/files/archive`    | Download all of a batch's files (zip). | Authenticated |

Both handlers check the session themselves (returning `401` when anonymous), so
each is its own auth boundary. They sit on opposite sides of the `proxy.ts`
matcher: the single-file path ends in a file extension (`.csv`/`.tsv`) the
matcher excludes, so the handler's own check is the **sole** gate; the
extensionless `archive` path is gated by the proxy too, a second
defense-in-depth layer. `proxy.test.ts` pins this asymmetry.

Two full-page error states are not routes but render for any path: a **404**
(`app/not-found.tsx`, shown for unmatched routes) and a **generic error**
(`app/error.tsx`, the client error boundary for a page that throws). Both are
standalone centered pages with a "Back to home" link and share the
`ErrorPage` component.

## Development

```bash
pnpm lint           # eslint (eslint-config-next core-web-vitals + typescript)
pnpm typecheck      # generate Next route types, then tsc --noEmit
pnpm test           # run the test suite once (Vitest)
pnpm test:watch     # run tests in watch mode
pnpm test:coverage  # run once with a coverage report (thresholds enforced; see vitest.config.ts)
```

Tests use [Vitest](https://vitest.dev) with React Testing Library in a jsdom
environment. Test files live next to the code they cover as `*.test.tsx`.

> Run `pnpm install` on the machine (and OS) where you run the tests. Vitest
> pulls a platform-native binary, so a `node_modules` installed on one OS (or
> copied between machines) won't run the suite on another without reinstalling.

## Layout

The repository root holds the framework and tooling config (`next.config.ts`,
`tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts` + `vitest.setup.ts`) and
the three server-side entry modules — `auth.ts` (Auth.js config and the
`authorized`/`session`/`jwt` callbacks), `env.ts` (fail-fast validation of
required env vars), and `proxy.ts` (route protection; the CSP lives in
`lib/content-security-policy.ts`). Everything else is organized by directory:

| Directory     | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`        | App Router routes (see [Pages](#pages)), plus the root `layout.tsx`, `globals.css`, the `error`/`not-found` boundaries, and the server actions colocated with them.                                                                                                                                                                                                                                                                                                                                                     |
| `components/` | React components, grouped by area — `ui/` shared primitives (`card`, `dialog`, `dialog-parts`, `button-styles`, `info-row`, `spinner`, `use-dialog-action`, `icons/`); `batches/` (summary/list cards, the list, status badge + filter, files card, detail actions, the new/edit/delete dialogs, download-all); `analysis/` (the sheet-table primitives, annotations/abundances cards, class charts, report dialog); `shell/` (the logged-in shell: `logged-in-template` → `app-shell`); plus `login/` and `settings/`. |
| `lib/`        | Framework-agnostic logic, grouped by area — `mf-service/` (the server-side backend client: `client`, `auth-token`, `types`, `errors`, and the `batches`/`files`/`version` endpoint groups, re-exported from its `index`); `batches/` (`user-batches`, `download-proxy`, `upload-to-signed-url`); `analysis/` (`parse-xlsx`, `group-features`, `column-distribution`); `format/` (`bytes`, `batch-date`); plus root `content-security-policy`, `app-info`, `theme`.                                                      |
| `scripts/`    | `generate-env.mjs` (`pnpm setup`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `test/`       | Shared test helpers (`factories`, `mocks`, `colors`, `matchmedia`).                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `types/`      | `next-auth.d.ts` (Auth.js type augmentation for `session.user.id`).                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Tests live beside the code they cover as `*.test.ts(x)`.

This uses the Next.js **App Router** (`app/`). Routes map to folders:
`app/page.tsx` is `/`, `app/login/page.tsx` is `/login`. New logged-in pages
should wrap their content in `LoggedInTemplate` from
`components/shell/logged-in-template.tsx` to stay visually consistent with
the rest of the logged-in area — and are protected automatically by `proxy.ts`,
with no per-page code. `LoggedInTemplate` is a Server Component that reads the
session and composes `AppShell`, the client component holding the shared chrome
(fixed header, navigation drawer, scrollable main).

## Backend

| Repository                                            | Role                                                     |
| ----------------------------------------------------- | -------------------------------------------------------- |
| [mf_service](https://github.com/tarcis-io/mf_service) | HTTP API `mf_app` talks to (FastAPI).                    |
| [mf_engine](https://github.com/tarcis-io/mf_engine)   | Core processing engine, used internally by `mf_service`. |

User authentication is handled in `mf_app` itself (see
[Authentication](#authentication)). `mf_app` reaches `mf_service` server-side
through a small client in `lib/mf-service`, pointed at the base URL in the
`MF_SERVICE_URL` environment variable. Each call identifies the end user with an
`X-User-Id` request header carrying the Google account id (the OAuth `sub`,
surfaced as `session.user.id`; see `auth.ts`), which `mf_service` uses to scope
every batch to its owner. In production each call additionally carries a
Google-signed ID token so `mf_service` can run privately (see
[Security](#security)). The full batch surface is wired up: the home page's
**Batches** card shows the total plus a per-status breakdown, and the
**/batches** page lists the signed-in user's batches (filterable by name and
status) and lets them create a batch, rename, and delete. `mf_service` has no
counts endpoint, so the totals are derived from the list server-side. The
**About** page is a second consumer: it reads `GET /version` to display the
running `mf_service` and `mf_engine` versions.

`MF_SERVICE_URL` is required in production (the app fails fast without it) and
optional locally — if it's unset, the batch views and the About version card
show an error/unavailable state and the rest of the app works.

**Creating a batch (three-step upload).** The file bytes never pass through
mf_app: the New-batch dialog creates the batch, `PUT`s each file straight to a
short-lived signed Cloud Storage URL (shown live as a per-file progress bar; the
CSP allows `storage.googleapis.com`), then confirms. The app guards the combined
size at `MAX_BATCH_UPLOAD_BYTES` (**1 GiB**) as a pre-upload sanity check. See
[`DEPLOYMENT.md`](./DEPLOYMENT.md#creating-a-batch-direct-to-storage-uploads) for
the full step-by-step and the required bucket CORS.

`POST /batches` also accepts optional abundance settings alongside the required
`name` — `statistic` (how replicates combine, default `mean`), `measure` (the
per-sample metric, default `area`), and `fields` (the `metadata.csv` column(s)
to group abundances by; omitted lets the engine choose). `createBatch` forwards
whichever the caller sets and omits the rest, so mf_service's defaults apply
otherwise.
