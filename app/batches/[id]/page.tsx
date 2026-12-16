import { notFound, unstable_rethrow } from "next/navigation";

import { auth } from "@/auth";
import AbundancesCard, {
  type AbundancesResult,
} from "@/components/abundances-card";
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
import InfoRow from "@/components/info-row";
import LoggedInTemplate from "@/components/templates/logged-in-template";
import { formatBatchDate } from "@/lib/format-batch-date";
import { parseWorkbook } from "@/lib/parse-xlsx";
import {
  BatchNotFoundError,
  fetchResultsWorkbook,
  getBatch,
  listBatchFiles,
  type Batch,
} from "@/lib/mf-service";

/**
 * `instant` is Next's route-segment config for the instant-navigation static
 * shell (see `partialPrefetching` in `next.config.ts`); setting it `false`
 * renders this route at request time instead of prerendering a shell. We need
 * that because the shared nav (`AppShell`) calls `usePathname()`, whose value
 * for a dynamic `[id]` route is only known at runtime — prerendering would fail
 * with `CLIENT_HOOK_DYNAMIC`. Fine here: the page is per-user and fetches an
 * uncached batch anyway. Being request-time also lets this component read
 * `params` and fetch directly (no Suspense boundary needed), so one fetch feeds
 * both the page title (the batch name) and the card.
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
    // Re-throw framework control-flow errors (hanging-promise under PPR,
    // redirect/notFound) rather than swallowing them into the card's error
    // state; a genuine fetch failure still degrades below.
    unstable_rethrow(error);
    console.error("BatchDetail: failed to load batch files", error);
    filesResult = { error: true };
  }

  // Results (Annotations + Abundances) only exist once processing is done, so
  // fetch + parse them only for a `processed` batch (any other status renders
  // neither card). Both are sheets of the one results workbook (`massflowai.xlsx`),
  // so fetch its bytes once and read both tabs from a single unzip. Like files,
  // a failure degrades the cards to their error state rather than throwing the
  // page. The Abundances card renders only when that sheet exists (older
  // workbooks may not have it); a parse failure still shows its error card.
  let annotationsResult: AnnotationsResult | null = null;
  let abundancesResult: AbundancesResult | null = null;
  if (batch.status === "processed") {
    try {
      const workbook = parseWorkbook(await fetchResultsWorkbook(userId, id));
      annotationsResult = workbook.firstSheet();
      abundancesResult = workbook.sheet("abundances");
    } catch (error) {
      // Re-throw framework control-flow errors first (see the files catch
      // above); a genuine fetch/parse failure still degrades below. One failure
      // covers both cards — they come from the same fetch + unzip.
      unstable_rethrow(error);
      console.error("BatchDetail: failed to load results workbook", error);
      annotationsResult = { error: true };
      abundancesResult = { error: true };
    }
  }

  return (
    <LoggedInTemplate title={batch.name || "Batch"}>
      <div className="flex flex-col gap-6">
        <BatchCard batch={batch} />
        {annotationsResult ? (
          <AnnotationsCard result={annotationsResult} />
        ) : null}
        {abundancesResult ? (
          <AbundancesCard result={abundancesResult} />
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
        <InfoRow label="Name">
          <span className="font-medium text-foreground/80">{batch.name}</span>
        </InfoRow>
        <InfoRow label="ID">
          <span className="font-mono text-xs text-foreground/70">{batch.id}</span>
        </InfoRow>
        <InfoRow label="Created">
          <time dateTime={batch.created} className="text-foreground/80">
            {formatBatchDate(batch.created)}
          </time>
        </InfoRow>
        <InfoRow label="Status">
          <StatusBadge status={batch.status} />
        </InfoRow>
        {/* Surface mf_service's failure reason, but only for an errored batch
            with a message (error_message is set only when status is "error";
            guard both so a stray value on another status never shows). */}
        {batch.status === "error" && batch.error_message ? (
          <InfoRow label="Error">
            <span className="whitespace-pre-line break-words text-danger-text">
              {batch.error_message}
            </span>
          </InfoRow>
        ) : null}
      </dl>
    </Card>
  );
}
