import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { auth } from "@/auth";
import BatchDetailActions from "@/components/batch-detail-actions";
import { StatusBadge } from "@/components/batch-status";
import BatchesIcon from "@/components/batches-icon";
import Card from "@/components/card";
import LoggedInTemplate from "@/components/templates/logged-in-template";
import { formatBatchDate } from "@/lib/format-batch-date";
import { BatchNotFoundError, getBatch, type Batch } from "@/lib/mf-service";

/**
 * Batch detail page (`/batches/[id]`): a single "Batch" card showing the batch's
 * name, id, status, and created date, with Edit and Delete actions (the same
 * dialogs as the list).
 *
 * The title is the literal "Batch". The card body reads per-user, uncached data
 * (`getBatch`), so it streams behind `<Suspense>` to keep the shell
 * prerenderable under PPR, mirroring the other batch pages.
 */
export default async function BatchDetail({
  params,
}: PageProps<"/batches/[id]">) {
  const { id } = await params;
  return (
    <LoggedInTemplate title="Batch">
      <Suspense fallback={<BatchCardFallback />}>
        <BatchCard id={id} />
      </Suspense>
    </LoggedInTemplate>
  );
}

/**
 * Fetch the batch and render its card. A missing session or a `404` from
 * mf_service (absent, or owned by another user — it scopes by `(user_id, id)`)
 * becomes `notFound()`, so Next renders the shared 404 page. Any *other* failure
 * (network/timeout/5xx) is left to throw to the error boundary (`app/error.tsx`),
 * so a transient backend hiccup isn't mislabelled as "not found".
 *
 * Exported for direct unit testing — its resolved output can't be asserted
 * through the page's Suspense boundary in jsdom.
 */
export async function BatchCard({ id }: { id: string }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) notFound();

  let batch: Batch;
  try {
    batch = await getBatch(userId, id);
  } catch (error) {
    if (error instanceof BatchNotFoundError) notFound();
    throw error;
  }

  return (
    <Card
      id="batch-detail"
      title="Batch"
      icon={<BatchesIcon className="h-4 w-4" />}
      actions={<BatchDetailActions batch={{ id: batch.id, name: batch.name }} />}
    >
      <dl className="flex flex-col gap-3 text-sm">
        <Row label="Name">
          <span className="font-medium text-foreground/80">{batch.name}</span>
        </Row>
        <Row label="ID">
          <span className="font-mono text-xs text-foreground/70">{batch.id}</span>
        </Row>
        <Row label="Status">
          <StatusBadge status={batch.status} />
        </Row>
        <Row label="Created">
          <time dateTime={batch.created} className="text-foreground/80">
            {formatBatchDate(batch.created)}
          </time>
        </Row>
      </dl>
    </Card>
  );
}

/** One `<dt>/<dd>` info row: a muted label and a right-aligned value (mirrors the About page). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-foreground/50">{label}</dt>
      <dd className="min-w-0 text-right">{children}</dd>
    </div>
  );
}

/** Placeholder matching the card's footprint so the layout doesn't jump when the batch streams in. */
function BatchCardFallback() {
  return (
    <div
      className="h-56 w-full animate-pulse rounded-xl border border-foreground/[.08] bg-foreground/[.03]"
      aria-hidden="true"
    />
  );
}
