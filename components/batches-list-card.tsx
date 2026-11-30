import Card from "@/components/card";
import BatchesCardError from "@/components/batches-card-error";
import BatchesIcon from "@/components/batches-icon";
import BatchesList, { type BatchListItem } from "@/components/batches-list";
import NewBatchDialog from "@/components/new-batch-dialog";
import { type Batch } from "@/lib/mf-service";
import { loadUserBatches } from "@/lib/user-batches";

/**
 * Formats a batch's created timestamp on the server so the string is identical
 * on prerender and hydration (a browser-formatted date can differ by
 * locale/timezone and trip a hydration warning). Fixed locale + UTC keep it
 * deterministic: `2026-01-15T09:30:00Z` → `15 Jan 2026`. An unparseable value
 * falls back to the raw string.
 */
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function formatCreated(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_FORMAT.format(date);
}

/**
 * Sort newest-first by `created`, then project each `Batch` to the
 * {@link BatchListItem} the list renders (adding the server-formatted date
 * label). Sorting server-side means the client list only filters, never
 * reorders. Compares parsed timestamps (not lexicographically) so a validly but
 * differently formatted timestamp still sorts right. Sorts a copy, not the input.
 */
function toSortedItems(batches: Batch[]): BatchListItem[] {
  return [...batches]
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
    .map((batch) => ({
      id: batch.id,
      name: batch.name,
      status: batch.status,
      created: batch.created,
      createdLabel: formatCreated(batch.created),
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
