import Link from "next/link";

import { SECONDARY_SURFACE } from "@/components/ui/button-styles";
import Card from "@/components/ui/card";
import BatchesCardError from "@/components/batches/summary-card-error";
import BatchesIcon from "@/components/ui/icons/batches";
import { STATUS_COLORS, STATUS_LABELS } from "@/components/batches/status-badge";
import { BATCH_STATUSES, summarizeBatches } from "@/lib/mf-service";
import { loadUserBatches } from "@/lib/batches/user-batches";

/**
 * Home-page card summarising the user's batches: the total, a per-status
 * breakdown (all five states, including zeros), and a link to the full page.
 *
 * A Server Component fetching via `loadUserBatches`. `mf_service` has no counts
 * endpoint, so totals are derived from the batch list. On failure it renders its
 * own error state (not throwing to `app/error.tsx`), so a backend hiccup degrades
 * just this card. Fetches per-user, uncached data, so the page wraps it in
 * `<Suspense>` for PPR.
 */
export default async function BatchesCard() {
  return (
    <Card
      id="batches-card-title"
      title="Batches"
      icon={<BatchesIcon className="h-4 w-4" />}
      footer={
        <Link
          href="/batches"
          // Full-width on mobile; shrinks to its content on lg+.
          className={`mt-6 flex h-10 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-medium motion-reduce:transition-none lg:inline-flex lg:w-auto ${SECONDARY_SURFACE}`}
        >
          View all batches
          <span aria-hidden="true">&rarr;</span>
        </Link>
      }
    >
      {await BatchesContent()}
    </Card>
  );
}

/** Fetch + render the body; session read, fetch, and error handling live in `loadUserBatches`. */
async function BatchesContent() {
  const result = await loadUserBatches("BatchesCard");
  if ("error" in result) {
    return <BatchesCardError />;
  }

  const summary = summarizeBatches(result.batches);

  return (
    <>
      <div className="flex items-baseline gap-3">
        <span className="text-4xl font-semibold tabular-nums tracking-tight text-foreground">
          {summary.total}
        </span>
        <span className="text-sm text-foreground/50">
          {summary.total === 1 ? "batch" : "batches"} total
        </span>
      </div>

      <dl className="mt-5 flex flex-col gap-2">
        {BATCH_STATUSES.map((status) => (
          <div
            key={status}
            className="flex items-center justify-between text-sm"
          >
            <dt className="flex items-center gap-2 text-foreground/60">
              {/* Status indicator — decorative (the label beside it carries the meaning). */}
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: STATUS_COLORS[status] }}
                aria-hidden="true"
              />
              {STATUS_LABELS[status]}
            </dt>
            <dd className="font-medium tabular-nums text-foreground/80">
              {summary.counts[status]}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
