"use server";

import { signIn, signOut } from "@/auth";
import { isDevLoginEnabled } from "@/env";

/**
 * The app's authentication Server Actions, together in one `"use server"` module.
 *
 * `signOutAction` *must* live here, not inline: its trigger is in the nav drawer
 * (a Client Component), and a Server Action reaches client code only by being
 * imported from a `"use server"` module. `signInAction` has no such constraint
 * but is colocated for symmetry. Either way they run on the server; the client
 * holds only a reference used as a `<form action>`.
 */

/** Begin Google sign-in; on success, land the user on the home page. */
export async function signInAction(): Promise<void> {
  await signIn("google", { redirectTo: "/" });
}

/**
 * Dev-only: sign in as the fake `DEV_USER` via the Credentials provider, so the
 * authenticated pages can be browsed locally without Google. Guarded by
 * `isDevLoginEnabled()` as defense-in-depth: even if its trigger rendered outside
 * dev, the action refuses rather than signing anyone in.
 */
export async function signInDevAction(): Promise<void> {
  if (!isDevLoginEnabled()) {
    throw new Error("Dev login is not enabled.");
  }
  await signIn("dev-login", { redirectTo: "/" });
}

/** Sign the current user out and return them to the login page. */
export async function signOutAction(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
