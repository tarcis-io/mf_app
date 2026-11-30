import { Suspense } from "react";

import { auth } from "@/auth";
import BatchesCard from "@/components/batches-card";
import LoggedInTemplate from "@/components/templates/logged-in-template";

export default function Home() {
  return (
    <LoggedInTemplate
      // The title is a session-read greeting, so stream it behind its own
      // Suspense boundary to keep the static shell prerenderable under PPR.
      // `showUserLabel={false}` drops the redundant name — the greeting shows it.
      title={
        <Suspense fallback={<GreetingFallback />}>
          <GreetingTitle />
        </Suspense>
      }
      showUserLabel={false}
    >
      {/* Per-user, uncached fetch, so wrap in Suspense to keep the rest of the
          page prerenderable under PPR. */}
      <Suspense fallback={<BatchesCardFallback />}>
        <BatchesCard />
      </Suspense>
    </LoggedInTemplate>
  );
}

/**
 * The header greeting "Hello, {name}" (name falls back to email, then to a plain
 * "Home" so it never reads "Hello, "). A Server Component reading the session,
 * isolated so `auth()` is the only thing in the title's Suspense boundary.
 * Exported for direct unit testing (can't be asserted through the boundary in jsdom).
 */
export async function GreetingTitle() {
  const session = await auth();
  const name = session?.user?.name ?? session?.user?.email ?? undefined;
  return <>{name ? `Hello, ${name}` : "Home"}</>;
}

/** Placeholder matching the title's footprint so the header doesn't shift when the greeting streams in. */
function GreetingFallback() {
  return (
    <span
      className="inline-block h-5 w-40 animate-pulse rounded-full bg-foreground/[.06] align-middle"
      aria-hidden="true"
    />
  );
}

/** Placeholder matching the card's footprint so the layout doesn't jump when the data streams in. */
function BatchesCardFallback() {
  return (
    <div
      className="h-56 w-full animate-pulse rounded-xl border border-foreground/[.08] bg-foreground/[.03]"
      aria-hidden="true"
    />
  );
}
