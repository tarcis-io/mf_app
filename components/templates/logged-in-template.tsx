import { Suspense, type ReactNode } from "react";

import { auth } from "@/auth";
import AppShell from "@/components/templates/app-shell";
import UserLabel from "@/components/user-label";

interface LoggedInTemplateProps {
  /** The page title. A string for most pages; any node for a page that streams a session-dependent title (see `AppShell`). */
  title: ReactNode;
  /**
   * Whether to show the user's name on the right of the header (default `true`).
   * The home page sets `false` — its title is already a "Hello, {name}"
   * greeting, so repeating the name would be redundant.
   */
  showUserLabel?: boolean;
  children: ReactNode;
}

/**
 * Shared Server Component shell for logged-in pages (Home, Batches, Settings,
 * About): fixed header with the page title, responsive nav drawer, scrollable
 * main region, around the page's content. The interactive parts live in
 * `AppShell` (a Client Component).
 *
 * The chrome and page content are static and prerender at build time; the only
 * request-time dependency is the session read in `UserLabelSlot`, isolated
 * behind `<Suspense>` so that under Cache Components / PPR (see `next.config.ts`)
 * the static shell still prerenders and only the label streams in. Reading
 * request data outside a Suspense boundary under `cacheComponents` throws
 * "uncached or runtime data during prerendering" at build time.
 *
 * Single place the chrome reads the session. The proxy guarantees a session
 * before any logged-in page renders; we still render defensively if absent.
 */
export default function LoggedInTemplate({
  title,
  showUserLabel = true,
  children,
}: LoggedInTemplateProps) {
  return (
    <AppShell
      title={title}
      userLabel={
        showUserLabel ? (
          <Suspense fallback={<UserLabelFallback />}>
            <UserLabelSlot />
          </Suspense>
        ) : undefined
      }
    >
      {children}
    </AppShell>
  );
}

/**
 * Reads the session and renders the user's label. Split out so `auth()` is the
 * only thing inside the Suspense boundary, keeping the rest of the shell
 * prerenderable. Exported for direct unit testing (its resolved output can't be
 * asserted through the Suspense boundary in jsdom).
 */
export async function UserLabelSlot() {
  const session = await auth();
  return <UserLabel user={session?.user} />;
}

/** Placeholder matching the label's footprint so the header doesn't shift when the real label streams in. */
function UserLabelFallback() {
  return (
    <div className="h-5 w-24 rounded-full bg-foreground/[.06]" aria-hidden="true" />
  );
}
