/**
 * The body shown when a batches card can't load its data (see `loadUserBatches`).
 * Shared by the home `BatchesCard` and the `/batches` `BatchesListCard` so the
 * wording can't drift: a quiet muted line inside the card shell (title + header
 * actions stay, so only the body degrades).
 */
export default function BatchesCardError() {
  return (
    <p className="text-sm text-foreground/50">
      Couldn&apos;t load batches right now.
    </p>
  );
}
