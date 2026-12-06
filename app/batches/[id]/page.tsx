import { notFound } from "next/navigation";
import { type ReactNode } from "react";

import { auth } from "@/auth";
import AnnotationsCard, {
  type AnnotationsResult,
} from "@/components/annotations-card";
import BatchDetailActions from "@/components/batch-detail-actions";
import BatchFilesCard, {
  type BatchFilesResult,
} from "@/components/batch-files-card";
import { StatusBadge } from "@/components/batch-status";
import BatchesIcon from "@/components/batches-icon";
import Card from "@/components/card";
import LoggedInTemplate from "@/components/templates/logged-in-template";
import { formatBatchDate } from "@/lib/format-batch-date";
import { parseCsv } from "@/lib/parse-csv";
import {
  BatchNotFoundError,
  fetchAnnotations,
  getBatch,
  listBatchFiles,
  type Batch,
} from "@/lib/mf-service";

/**
 * Render this route at request time, not as a prerendered static shell. The
 * shared nav (`AppShell`) calls `usePathname()`, whose value for a dynamic
 * `[id]` route is only known at runtime — prerendering would fail with
 * `CLIENT_HOOK_DYNAMIC`. Fine here: the page is per-user and fetches an uncached
 * batch anyway. Being request-time also lets this component read `params` and
 * fetch directly (no Suspense boundary needed), so one fetch feeds both the
 * page title (the batch name) and the card.
 */
export const instant = false;

/**
 * Batch detail page (`/batches/[id]`): a single "Batch" card with the batch's
 * name, id, status, and created date, plus Edit/Delete (the same dialogs as the
 * list). The page title is the batch's own name — so it reads "My First Batch",
 * not a second "Batch" beside the card heading.
 *
 * A missing session or a `404` (batch absent, or owned by another user — mf_service
 * scopes by `(user_id, id)`) becomes `notFound()`. Any other failure throws to the
 * error boundary, so a transient backend hiccup isn't mislabelled as "not found".
 */
export default async function BatchDetail({
  params,
}: PageProps<"/batches/[id]">) {
  const { id } = await params;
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

  // Files load after (and independently of) the batch: the batch exists, so a
  // files failure degrades the Files card to its error state rather than 404ing
  // or throwing the whole page. A still-uploading batch simply lists fewer files.
  let filesResult: BatchFilesResult;
  try {
    filesResult = { files: await listBatchFiles(userId, id) };
  } catch (error) {
    console.error("BatchDetail: failed to load batch files", error);
    filesResult = { error: true };
  }

  // Annotations only exist once processing is done, so fetch + parse them only
  // for a `processed` batch (any other status renders no Annotations card at
  // all). Like files, a failure degrades to the card's error state rather than
  // throwing the page.
  let annotationsResult: AnnotationsResult | null = null;
  if (batch.status === "processed") {
    try {
      annotationsResult = parseCsv(await fetchAnnotations(userId, id));
    } catch (error) {
      console.error("BatchDetail: failed to load annotations", error);
      annotationsResult = { error: true };
    }
  }

  return (
    <LoggedInTemplate title={batch.name || "Batch"}>
      <div className="flex flex-col gap-6">
        <BatchCard batch={batch} />
        {annotationsResult ? (
          <AnnotationsCard result={annotationsResult} />
        ) : null}
        <BatchFilesCard batchId={batch.id} result={filesResult} />
      </div>
    </LoggedInTemplate>
  );
}

/** The batch's detail card. Presentational — the page fetches and passes the batch in. */
function BatchCard({ batch }: { batch: Batch }) {
  return (
    <Card
      id="batch-detail"
      title="Batch"
      icon={<BatchesIcon className="h-4 w-4" />}
      // Edit/Delete sit in the footer (card bottom), matching the home card's
      // action placement and the read-then-act flow.
      footer={
        <div className="mt-6 flex justify-end">
          <BatchDetailActions batch={{ id: batch.id, name: batch.name }} />
        </div>
      }
    >
      <dl className="flex flex-col gap-3 text-sm">
        <Row label="Name">
          <span className="font-medium text-foreground/80">{batch.name}</span>
        </Row>
        <Row label="ID">
          <span className="font-mono text-xs text-foreground/70">{batch.id}</span>
        </Row>
        <Row label="Created">
          <time dateTime={batch.created} className="text-foreground/80">
            {formatBatchDate(batch.created)}
          </time>
        </Row>
        <Row label="Status">
          <StatusBadge status={batch.status} />
        </Row>
        {/* Surface mf_service's failure reason, but only for an errored batch
            with a message (error_message is set only when status is "error";
            guard both so a stray value on another status never shows). */}
        {batch.status === "error" && batch.error_message ? (
          <Row label="Error">
            <span className="whitespace-pre-line break-words text-danger-text">
              {batch.error_message}
            </span>
          </Row>
        ) : null}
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
