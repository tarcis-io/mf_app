import Card from "@/components/ui/card";
import BatchesCardError from "@/components/batches/summary-card-error";
import BatchesIcon from "@/components/ui/icons/batches";
import BatchesList, { type BatchListItem } from "@/components/batches/list";
import NewBatchDialog from "@/components/batches/new-dialog";
import { formatBatchDate } from "@/lib/format/batch-date";
import { type Batch } from "@/lib/mf-service";
import { loadUserBatches } from "@/lib/batches/user-batches";

/**
 * Sort newest-first by `created`, then project each `Batch` to the
 * {@link BatchListItem} the list renders (adding the server-formatted date
 * label via {@link formatBatchDate}). Sorting server-side means the client list
 * only filters, never reorders. Compares parsed timestamps (not
 * lexicographically) so a validly but differently formatted timestamp still
 * sorts right. Sorts a copy, not the input.
 */
function toSortedItems(batches: Batch[]): BatchListItem[] {
  return [...batches]
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
    .map((batch) => ({
      id: batch.id,
      name: batch.name,
      status: batch.status,
      created: batch.created,
      createdLabel: formatBatchDate(batch.created),
    }));
}

/**
 * Card for the Batches page: the user's batches as a filterable (name + status)
 * list, newest first.
 *
 * A Server Component mirroring `BatchesCard`: it reads the session and fetches
 * via `loadUserBatches` (so the base URL and `X-User-Id` header stay off the
 * browser), sorts + formats here, and hands the finished list to the
 * `BatchesList` Client Component. On failure it renders its own error state (not
 * throwing to `app/error.tsx`), so a backend hiccup degrades just this card.
 * Fetches per-user, uncached data, so the page wraps it in `<Suspense>` for PPR.
 */
export default async function BatchesListCard() {
  return (
    <Card
      id="batches-list-title"
      title="Batches"
      icon={<BatchesIcon className="h-4 w-4" />}
      // "+ New" lives in the header, not the body, so it's available even when
      // the list itself fails to load.
      actions={<NewBatchDialog />}
    >
      {await BatchesListContent()}
    </Card>
  );
}

/** Fetch + sort the batches; session read, fetch, and error handling live in `loadUserBatches`. */
async function BatchesListContent() {
  const result = await loadUserBatches("BatchesListCard");
  if ("error" in result) {
    return <BatchesCardError />;
  }

  return <BatchesList batches={toSortedItems(result.batches)} />;
}
