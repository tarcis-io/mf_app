import { Suspense } from "react";

import BatchesListCard from "@/components/batches-list-card";
import LoggedInTemplate from "@/components/templates/logged-in-template";

export default function Batches() {
  return (
    <LoggedInTemplate title="Batches">
      {/* Per-user, uncached fetch, so wrap in Suspense to keep the rest of the
          page prerenderable under PPR. */}
      <Suspense fallback={<BatchesListCardFallback />}>
        <BatchesListCard />
      </Suspense>
    </LoggedInTemplate>
  );
}

/** Placeholder matching the card's footprint so the layout doesn't jump when the list streams in. */
function BatchesListCardFallback() {
  return (
    <div
      className="h-80 w-full animate-pulse rounded-xl border border-foreground/[.08] bg-foreground/[.03]"
      aria-hidden="true"
    />
  );
}
