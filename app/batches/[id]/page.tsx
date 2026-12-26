import { notFound, unstable_rethrow } from "next/navigation";

import { auth } from "@/auth";
import AbundancesCard, {
  type AbundancesResult,
} from "@/components/analysis/abundances-card";
import AnnotationsCard, {
  type AnnotationsResult,
} from "@/components/analysis/annotations-card";
import BatchDetailActions from "@/components/batches/detail-actions";
import BatchFilesCard, {
  type BatchFilesResult,
} from "@/components/batches/files-card";
import { StatusBadge } from "@/components/batches/status-badge";
import BatchesIcon from "@/components/ui/icons/batches";
import Card from "@/components/ui/card";
import InfoRow from "@/components/ui/info-row";
import LoggedInTemplate from "@/components/shell/logged-in-template";
import { formatBatchDate } from "@/lib/format/batch-date";
import { parseWorkbook } from "@/lib/analysis/parse-xlsx";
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
 * The columns the Annotations sheet offers for the report (its header), or null
 * when the sheet is absent or errored.
 */
function annotationReportColumns(
  result: AnnotationsResult | null,
): string[] | null {
  return result && !("error" in result) ? result.header : null;
}

/**
 * The results workbook names each abundance sheet `abundances - <field>`, where
 * `<field>` is the metadata column it groups by. These pick those sheets out of
 * the workbook's sheet list and recover the `<field>` for the card's tab label.
 */
const ABUNDANCE_SHEET_PREFIX = "abundances - ";
function isAbundanceSheetName(name: string): boolean {
  return name.toLowerCase().startsWith(ABUNDANCE_SHEET_PREFIX);
}
function abundanceFieldName(name: string): string {
  return name.slice(ABUNDANCE_SHEET_PREFIX.length).trim();
}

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

  // The batch loaded first (it decides notFound() and whether results exist).
  // Files and — for a processed batch — the results workbook are independent of
  // each other, so fetch them concurrently instead of serially. Each still
  // degrades to its own card's error state on a genuine failure (a hiccup must
  // not 404 or throw the whole page; a still-uploading batch simply lists fewer
  // files, and a workbook may carry no abundance sheets), while framework
  // control-flow errors (a hanging promise under PPR, redirect/notFound) are
  // re-thrown via `unstable_rethrow` rather than swallowed. Handlers are attached
  // at creation (`.then`/`.catch`), so neither promise floats unhandled while the
  // other is awaited.
  type ResultsPair = {
    annotations: AnnotationsResult | null;
    abundances: AbundancesResult | null;
  };

  const filesPromise: Promise<BatchFilesResult> = listBatchFiles(userId, id)
    .then((files): BatchFilesResult => ({ files }))
    .catch((error: unknown): BatchFilesResult => {
      unstable_rethrow(error);
      console.error("BatchDetail: failed to load batch files", error);
      return { error: true };
    });

  // The Annotations sheet (first sheet) and every `abundances - <field>` sheet
  // come from one unzip.
  const resultsPromise: Promise<ResultsPair> =
    batch.status === "processed"
      ? fetchResultsWorkbook(userId, id)
          .then((bytes): ResultsPair => {
            const workbook = parseWorkbook(bytes);
            // One tab per `abundances - <field>` sheet, in workbook order. The
            // names come from the workbook itself, so each `sheet(name)` resolves.
            const abundanceTabs = workbook
              .sheetNames()
              .filter(isAbundanceSheetName)
              .map((name) => ({
                field: abundanceFieldName(name),
                sheet: workbook.sheet(name)!,
              }));
            return {
              annotations: workbook.firstSheet(),
              // No abundance sheets → null, so the card is omitted (as before,
              // when there was simply no "Abundances" sheet to show).
              abundances:
                abundanceTabs.length > 0 ? { tabs: abundanceTabs } : null,
            };
          })
          .catch((error: unknown): ResultsPair => {
            unstable_rethrow(error);
            console.error("BatchDetail: failed to load results workbook", error);
            return { annotations: { error: true }, abundances: { error: true } };
          })
      : Promise.resolve<ResultsPair>({ annotations: null, abundances: null });

  const [
    filesResult,
    { annotations: annotationsResult, abundances: abundancesResult },
  ] = await Promise.all([filesPromise, resultsPromise]);

  // Columns the Generate-report dialog can offer, derived from the parsed sheets
  // (null when a sheet is absent/errored). Handed to the detail actions.
  const annotationsColumns = annotationReportColumns(annotationsResult);
  // The report dialog still offers a single Abundances section; feed it the
  // first field's columns as representative (the per-field sheets share the same
  // feature/sample columns). Null when abundances are absent or errored.
  const abundancesColumns =
    abundancesResult &&
    !("error" in abundancesResult) &&
    abundancesResult.tabs.length > 0
      ? abundancesResult.tabs[0]!.sheet.header
      : null;

  return (
    <LoggedInTemplate title={batch.name || "Batch"}>
      <div className="flex flex-col gap-6">
        <BatchCard
          batch={batch}
          annotationsColumns={annotationsColumns}
          abundancesColumns={abundancesColumns}
        />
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
function BatchCard({
  batch,
  annotationsColumns,
  abundancesColumns,
}: {
  batch: Batch;
  annotationsColumns: string[] | null;
  abundancesColumns: string[] | null;
}) {
  return (
    <Card
      id="batch-detail"
      title="Batch"
      icon={<BatchesIcon className="h-4 w-4" />}
      // The report/edit/delete actions sit in the footer (card bottom), matching
      // the home card's action placement and the read-then-act flow.
      footer={
        <div className="mt-6 flex justify-end">
          <BatchDetailActions
            batch={{ id: batch.id, name: batch.name }}
            annotationsColumns={annotationsColumns}
            abundancesColumns={abundancesColumns}
          />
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
