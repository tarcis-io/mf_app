# mf_app

**MassFlow AI** — the [Next.js](https://nextjs.org) frontend for MassFlow, the
metabolomics batch-processing platform.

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
pnpm setup    # scaffold a ready-to-run .env.local
pnpm dev      # http://localhost:3000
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
AUTH_SECRET=...        # still needed to sign the session (npx auth secret)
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
pnpm build   # production build
pnpm start   # run the production build
```

## Deployment

`mf_app` ships with a `Dockerfile` (multi-stage, Next.js standalone output)
and is set up to run on **Google Cloud Run**. See **[`DEPLOYMENT.md`](./DEPLOYMENT.md)**
for the full guide: building the image, the required production environment
variables (`AUTH_URL`, `AUTH_TRUST_HOST`, secrets via Secret Manager), the
Google OAuth redirect-URI setup, and troubleshooting.

## Security

Every response carries hardening headers, all static and all from
`next.config.ts`: a **Content-Security-Policy** plus `Strict-Transport-Security`,
`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`, and `X-DNS-Prefetch-Control`.
The CSP is static (no
per-request nonce) so it works with Partial Prerendering and a CDN, which is why
`script-src` allows `'unsafe-inline'` as a deliberate trade-off. The full
directive-by-directive rationale lives next to the code in
**`lib/content-security-policy.ts`** (the one canonical place; wired into the
response headers by `next.config.ts`); `proxy.ts` handles only auth
route-protection.

**Service-to-service calls.** In production, every request to `mf_service`
carries a Google-signed OIDC ID token (from the Cloud Run metadata server) so
`mf_service` can run privately and accept calls only from mf-app. It's separate
from the per-user `X-User-Id` header — the token authenticates the *service*,
`X-User-Id` identifies the *user* — and is skipped outside production, so local
dev needs no Google credentials. Full flow (and the `roles/run.invoker` grant)
in `lib/mf-service.ts` and
[`DEPLOYMENT.md`](./DEPLOYMENT.md#service-to-service-authentication).

## Pages

| Path          | Description                                                   | Access        |
| ------------- | ------------------------------------------------------------- | ------------- |
| `/api/auth/*` | Auth.js OAuth endpoints (sign in/out, callback, session).     | Public        |
| `/login`      | Login page.                                                   | Public        |
| `/`           | Home page.                                                    | Authenticated |
| `/about`      | About page.                                                   | Authenticated |
| `/batches`    | Batches page.                                                 | Authenticated |
| `/batches/<id>` | Batch detail page (name, id, status, created; edit/delete). | Authenticated |
| `/settings`   | Settings page.                                                | Authenticated |

All routes except `/login` require an authenticated session; unauthenticated
requests are redirected to `/login` by the proxy (see
[Authentication](#authentication) and `proxy.ts`). Logged-in pages share a
common shell via the `LoggedInTemplate` component — see [Layout](#layout)
below.

Two full-page error states are not routes but render for any path: a **404**
(`app/not-found.tsx`, shown for unmatched routes) and a **generic error**
(`app/error.tsx`, the client error boundary for a page that throws). Both are
standalone centered pages with a "Back to home" link and share the
`ErrorPage` component.

## Development

```bash
pnpm lint          # eslint (eslint-config-next core-web-vitals + typescript)
pnpm typecheck     # generate Next route types, then tsc --noEmit
pnpm test          # run the test suite once (Vitest)
pnpm test:watch    # run tests in watch mode
pnpm test:coverage # run once with a coverage report (thresholds enforced; see vitest.config.ts)
```

Tests use [Vitest](https://vitest.dev) with React Testing Library in a jsdom
environment. Test files live next to the code they cover as `*.test.tsx`.

> Run `pnpm install` on the machine (and OS) where you run the tests. Vitest
> pulls a platform-native binary, so a `node_modules` installed on one OS (or
> copied between machines) won't run the suite on another without reinstalling.

## Layout

```
mf_app/                                    # repository root
├── package.json
├── pnpm-workspace.yaml
├── .nvmrc                                 # Node version for local dev (matches the Dockerfile)
├── next.config.ts                         # Next.js config (Turbopack + Tailwind)
├── tsconfig.json                          # path alias: "@/*" -> "./*"
├── eslint.config.mjs
├── vitest.config.ts                       # test runner config (jsdom + "@/*" alias)
├── vitest.setup.ts                        # global test setup (jest-dom matchers)
├── auth.ts                                # Auth.js (NextAuth) config + authorized/session callbacks
├── auth.test.ts                           # tests for the authorized + session callbacks
├── env.ts                                 # fail-fast validation of required env vars
├── env.test.ts
├── proxy.ts                               # route protection (Next 16 proxy); CSP lives in lib/content-security-policy.ts
├── proxy.test.ts
├── .env.example                           # template for required env vars
├── DEPLOYMENT.md                          # Cloud Run deployment guide (env contract, OAuth)
├── README.md
├── scripts/
│   ├── generate-env.mjs                   # `pnpm setup`: scaffold a ready-to-run .env.local (AUTH_SECRET + dev-login)
│   └── generate-env.test.ts
├── test/
│   ├── colors.ts                          # shared test helper: hex↔rgb() color-mix assertions
│   └── matchmedia.ts                      # shared test helper: controllable matchMedia stub
├── types/
│   └── next-auth.d.ts                     # Auth.js type augmentation (session.user.id)
├── lib/
│   ├── mf-service.ts                      # server-side mf_service client (batches, /version) + summary helper
│   ├── mf-service.test.ts
│   ├── user-batches.ts                    # shared loader: session → listBatches → {batches}|{error} (home + /batches cards)
│   ├── user-batches.test.ts
│   ├── format-batch-date.ts               # shared server-side created-date formatter (list + detail page), hydration-safe
│   ├── content-security-policy.ts         # the CSP (canonical home); imported by next.config.ts, survives App Hosting's config rewrite
│   ├── content-security-policy.test.ts
│   ├── app-info.ts                        # app identity single source of truth (name/version/URL/repos)
│   ├── app-info.test.ts
│   ├── theme.ts                           # theme preference: storage key, init script, apply/read helpers
│   └── theme.test.ts
├── public/
│   └── logo.svg                           # wordmark logo (login page + drawer)
├── components/
│   ├── card.tsx                           # shared card shell (icon + title, optional actions/footer)
│   ├── card.test.tsx
│   ├── dialog.tsx                         # shared modal built on <dialog> (backdrop/Escape to close)
│   ├── dialog.test.tsx
│   ├── dialog-parts.tsx                   # shared dialog footer/buttons/error-banner primitives
│   ├── dialog-parts.test.tsx
│   ├── batch-status.tsx                   # status labels + colors + StatusBadge (shared by card & list)
│   ├── batch-status.test.tsx
│   ├── batches-icon.tsx                   # shared "batches" glyph (drawer link + card title)
│   ├── batches-icon.test.tsx
│   ├── batches-card.tsx                   # home-page card: batch total + per-status counts
│   ├── batches-card.test.tsx
│   ├── batches-card-error.tsx             # shared "couldn't load batches" body (both batches cards)
│   ├── batches-card-error.test.tsx
│   ├── batches-list-card.tsx              # /batches card: server fetch + sort, hosts the "+ New" dialog
│   ├── batches-list-card.test.tsx
│   ├── batches-list.tsx                   # client list: name/status filters + per-row edit/delete; rows link to /batches/<id>
│   ├── batches-list.test.tsx
│   ├── batch-detail-actions.tsx           # detail page's edit/delete (reuses the dialogs); delete redirects to /batches
│   ├── batch-detail-actions.test.tsx
│   ├── new-batch-dialog.tsx               # "+ New" trigger + create-batch form (5 file uploads)
│   ├── new-batch-dialog.test.tsx
│   ├── edit-batch-dialog.tsx              # rename-batch dialog
│   ├── edit-batch-dialog.test.tsx
│   ├── delete-batch-dialog.tsx            # delete-batch confirmation dialog
│   ├── delete-batch-dialog.test.tsx
│   ├── neural-network-background.tsx      # decorative animated login backdrop
│   ├── neural-network-background.test.tsx
│   ├── error-page.tsx                     # shared centered layout for 404 / 500
│   ├── error-page.test.tsx
│   ├── user-label.tsx                     # signed-in user's name/email (header)
│   ├── user-label.test.tsx
│   ├── theme-radio.tsx                    # Settings theme selector (System/Light/Dark)
│   ├── theme-radio.test.tsx
│   └── templates/
│       ├── logged-in-template.tsx         # server shell: reads session, composes AppShell
│       ├── logged-in-template.test.tsx
│       ├── app-shell.tsx                  # client chrome: fixed header, nav drawer, scrollable main
│       ├── app-shell.hooks.ts             # drawer drag-to-close + dismiss/scroll-lock hooks
│       ├── app-shell.hooks.test.tsx
│       └── app-shell.test.tsx
└── app/
    ├── layout.tsx                         # root layout (fonts, metadata, viewport)
    ├── globals.css                        # Tailwind entrypoint + theme tokens
    ├── actions.ts                         # server actions (sign-in, sign-out)
    ├── actions.test.ts
    ├── not-found.tsx                      # 404 page (unmatched routes)
    ├── not-found.test.tsx
    ├── error.tsx                          # generic error boundary (client)
    ├── error.test.tsx
    ├── favicon.ico
    ├── icon.svg
    ├── icon.png
    ├── apple-icon.png
    ├── page.tsx                           # "/" — home page (logged-in)
    ├── page.test.tsx
    ├── api/
    │   └── auth/[...nextauth]/route.ts    # Auth.js OAuth endpoints
    ├── login/
    │   ├── page.tsx                       # "/login" — login page
    │   └── page.test.tsx
    ├── about/
    │   ├── page.tsx                       # "/about" — about page
    │   └── page.test.tsx
    ├── batches/
    │   ├── page.tsx                       # "/batches" — batches page
    │   ├── page.test.tsx
    │   ├── actions.ts                     # server actions: create / rename / delete a batch
    │   └── actions.test.ts
    └── settings/
        ├── page.tsx                       # "/settings" — settings page
        └── page.test.tsx
```

This uses the Next.js **App Router** (`app/`). Routes map to folders:
`app/page.tsx` is `/`, `app/login/page.tsx` is `/login`. New logged-in pages
should wrap their content in `LoggedInTemplate` from
`components/templates/logged-in-template.tsx` to stay visually consistent with
the rest of the logged-in area — and are protected automatically by `proxy.ts`,
with no per-page code. `LoggedInTemplate` is a Server Component that reads the
session and composes `AppShell`, the client component holding the shared chrome
(fixed header, navigation drawer, scrollable main). Tests live beside the code
they cover as `*.test.tsx` (and `*.test.ts`).

## Backend

| Repository                                            | Role                                                     |
| ----------------------------------------------------- | -------------------------------------------------------- |
| [mf_service](https://github.com/tarcis-io/mf_service) | HTTP API `mf_app` talks to (FastAPI).                    |
| [mf_engine](https://github.com/tarcis-io/mf_engine)   | Core processing engine, used internally by `mf_service`. |

User authentication is handled in `mf_app` itself (see
[Authentication](#authentication)). `mf_app` reaches `mf_service` server-side
through a small client in `lib/mf-service.ts`, pointed at the base URL in the
`MF_SERVICE_URL` environment variable. Each call identifies the end user with an
`X-User-Id` request header carrying the Google account id (the OAuth `sub`,
surfaced as `session.user.id`; see `auth.ts`), which `mf_service` uses to scope
every batch to its owner. In production each call additionally carries a
Google-signed ID token so `mf_service` can run privately (see
[Security](#security)). The full batch surface is wired up: the home page's
**Batches** card shows the total plus a per-status breakdown, and the
**/batches** page lists the signed-in user's batches (filterable by name and
status) and lets them create a batch (uploading the five required files via
`POST /batches`), rename, and delete. `mf_service` has no counts endpoint, so the totals are derived from the
list server-side. The **About** page is a second consumer: it reads
`GET /version` to display the running `mf_service` and `mf_engine` versions.

`MF_SERVICE_URL` is required in production (the app fails fast without it) and
optional locally — if it's unset, the batch views and the About version card
show an error/unavailable state and the rest of the app works.

**Upload size.** A batch's five files post in one Server Action request, so
`next.config.ts` raises its `bodySizeLimit` to **32 MB** (from Next's 1 MB
default) — the limit is the whole request body, not per file. See
[`DEPLOYMENT.md`](./DEPLOYMENT.md#upload-size-and-instance-memory) for details.
