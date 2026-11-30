import NextAuth, { type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";

import { isDevLoginEnabled, validateEnv } from "@/env";

// Fail fast at server start on missing secrets (no-op during `next build`; see
// `@/env`). Runs as an import side-effect, and this module is the import root
// for both the app and `proxy.ts`, so it validates every server runtime.
validateEnv();

/**
 * Auth.js (NextAuth v5) config. Google is the sole identity provider; no DB
 * adapter, so sessions are stateless JWTs in an encrypted cookie. Required env
 * vars are validated in `@/env`; the Google provider reads its ID/secret from
 * the environment automatically.
 */

/** Exact callback signatures, derived from Auth.js config. */
type AuthorizedCallback = NonNullable<
  NonNullable<NextAuthConfig["callbacks"]>["authorized"]
>;
type SessionCallback = NonNullable<
  NonNullable<NextAuthConfig["callbacks"]>["session"]
>;

/**
 * Gatekeeper run by `proxy.ts` on every matched request: on `/login`, redirect
 * authenticated users home (anonymous may stay); on every other route, require
 * a session (`false` → Auth.js redirects to `signIn`). Exported for unit tests.
 */
export const authorized: AuthorizedCallback = ({ auth, request }) => {
  const isLoggedIn = Boolean(auth?.user);
  const isOnLogin = request.nextUrl.pathname === "/login";

  if (isOnLogin) {
    if (isLoggedIn) {
      return Response.redirect(new URL("/", request.nextUrl.origin));
    }
    return true;
  }

  return isLoggedIn;
};

/**
 * Copy `token.sub` onto `session.user.id` (typed via `types/next-auth.d.ts`),
 * the id sent to mf_service as `X-User-Id` (see `lib/mf-service.ts`). Guarded
 * though Auth.js always sets `sub` for an authenticated JWT. Exported for tests.
 */
export const session: SessionCallback = ({ session, token }) => {
  if (token.sub) {
    session.user.id = token.sub;
  }
  return session;
};

type JwtCallback = NonNullable<NonNullable<NextAuthConfig["callbacks"]>["jwt"]>;

/**
 * Pin `token.sub` to the user id at sign-in. The Google flow already sets it,
 * but the Credentials provider doesn't populate it reliably — copying it here
 * keeps the `session` callback provider-agnostic. Exported for tests.
 */
export const jwt: JwtCallback = ({ token, user }) => {
  if (user?.id) {
    token.sub = user.id;
  }
  return token;
};

/** The stable, obviously-fake identity returned by the dev-only login. */
const DEV_USER = {
  id: "dev-user",
  name: "Dev User",
  email: "dev@massflow.local",
};

/**
 * Dev-only provider: one click signs in as `DEV_USER`, no password or external
 * service. Added to `providers` only when `isDevLoginEnabled()` (never in prod;
 * see `@/env`).
 */
const devLoginProvider = Credentials({
  id: "dev-login",
  name: "Dev login",
  credentials: {},
  authorize: () => DEV_USER,
});

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: isDevLoginEnabled() ? [Google, devLoginProvider] : [Google],
  session: { strategy: "jwt" }, // stateless — no DB adapter
  // Our custom login page, not Auth.js's default `/api/auth/signin`.
  pages: {
    signIn: "/login",
  },
  callbacks: {
    authorized,
    jwt,
    session,
  },
});
