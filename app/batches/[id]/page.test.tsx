import type { ReactNode } from "react";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BatchNotFoundError } from "@/lib/mf-service";
import { makeBatch } from "@/test/factories";

// LoggedInTemplate is the shared shell (a client component using usePathname,
// drawer hooks, etc.). Stub it with a minimal shell that surfaces the title as
// an <h1> and renders children, so this test covers the page's own data/title/
// card wiring without the full shell. LoggedInTemplate has its own tests.
vi.mock("@/components/shell/logged-in-template", () => ({
  default: (props: { title: ReactNode; children: ReactNode }) => (
    <div data-testid="logged-in-template">
      <h1>{props.title}</h1>
      {props.children}
    </div>
  ),
}));

// The page reads the session via `auth()` and fetches via `@/lib/mf-service`.
// Stub both so the test drives rendering directly, without the Auth.js runtime
// or a real network call (the client's fetch behavior is covered in
// `lib/mf-service.test.ts`).
const { auth, getBatch, listBatchFiles, fetchResultsWorkbook, parseWorkbook } =
  vi.hoisted(() => ({
    auth: vi.fn(),
    getBatch: vi.fn(),
    listBatchFiles: vi.fn(),
    fetchResultsWorkbook: vi.fn(),
    parseWorkbook: vi.fn(),
  }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/mf-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mf-service")>();
  return { ...actual, getBatch, listBatchFiles, fetchResultsWorkbook };
});
// The page opens the results workbook once, reading the first sheet for
// Annotations and every `abundances - <field>` sheet for the Abundances tabs.
// Stub the opener so this test stays about the page's wiring (fetch bytes →
// open → hand each sheet to its card); the real xlsx parsing is covered in
// `lib/parse-xlsx.test.ts`.
vi.mock("@/lib/analysis/parse-xlsx", () => ({ parseWorkbook }));

type StubSheet = { header: string[]; rows: string[][] };

/**
 * A stub Workbook. `first` is the Annotations (first) sheet; `sheets` maps extra
 * worksheet display names → parsed sheets (e.g. the `abundances - <field>`
 * tabs), surfaced via sheetNames()/sheet().
 */
function stubWorkbook(opts: {
  first?: StubSheet;
  sheets?: Record<string, StubSheet>;
}) {
  const sheets = opts.sheets ?? {};
  return {
    sheetNames: () => Object.keys(sheets),
    firstSheet: () =>
      opts.first ?? { header: ["compound", "score"], rows: [["Alanine", "0.98"]] },
    sheet: (name: string) => {
      const key = Object.keys(sheets).find(
        (n) => n.toLowerCase() === name.toLowerCase(),
      );
      return key ? sheets[key]! : null;
    },
  };
}

// `notFound()` throws a sentinel in Next; model that so the test can assert the
// not-found path without pulling in the real navigation runtime.
const NOT_FOUND = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw NOT_FOUND;
  },
  // The page guards its fetch catches with `unstable_rethrow` (so Next's
  // control-flow errors propagate instead of degrading a card). Model just
  // enough of it: re-throw anything carrying a framework `digest`, no-op
  // otherwise — matching the real behavior these tests depend on.
  unstable_rethrow: (error: unknown) => {
    if (
      typeof error === "object" &&
      error !== null &&
      "digest" in error &&
      typeof (error as { digest: unknown }).digest === "string"
    ) {
      throw error;
    }
  },
}));

// The Edit/Delete actions are a Client Component with its own behavior; stub it
// to a marker so this test stays about the page's data rendering. Its real
// behavior (dialogs, redirect-on-delete) is exercised via batch-detail-actions.test.
vi.mock("@/components/batches/detail-actions", () => ({
  default: ({ batch }: { batch: { id: string; name: string } }) => (
    <div data-testid="detail-actions" data-batch-id={batch.id}>
      actions for {batch.name}
    </div>
  ),
}));

// The Files card has its own tests; stub it to a marker that surfaces the batch
// id and whether it received an error result, so this test just verifies the
// page fetches files and wires the card.
vi.mock("@/components/batches/files-card", () => ({
  default: ({
    batchId,
    result,
  }: {
    batchId: string;
    result: { error?: true; files?: unknown[] };
  }) => (
    <div
      data-testid="files-card"
      data-batch-id={batchId}
      data-state={"error" in result ? "error" : "ok"}
    />
  ),
}));

// The Annotations card has its own tests; stub it to a marker that surfaces the
// result it received (error vs. the parsed header/row counts) so this test only
// verifies the page's wiring: fetch+parse for a processed batch, nothing
// otherwise.
vi.mock("@/components/analysis/annotations-card", () => ({
  default: ({
    result,
  }: {
    result:
      | { error: true }
      | { header: string[]; rows: string[][] };
  }) => (
    <div
      data-testid="annotations-card"
      data-state={"error" in result ? "error" : "ok"}
      data-cols={"error" in result ? "" : result.header.length}
      data-rows={"error" in result ? "" : result.rows.length}
    />
  ),
}));

// The Abundances card is stubbed the same way — it has its own tests; here we
// only verify the page renders it (and with which result) for the right cases.
vi.mock("@/components/analysis/abundances-card", () => ({
  default: ({
    result,
  }: {
    result:
      | { error: true }
      | { tabs: { field: string; sheet: StubSheet }[] };
  }) => (
    <div
      data-testid="abundances-card"
      data-state={"error" in result ? "error" : "ok"}
      data-tabs={"error" in result ? "" : result.tabs.length}
      data-fields={
        "error" in result ? "" : result.tabs.map((t) => t.field).join(",")
      }
    />
  ),
}));

import BatchDetail from "./page";

/** Render the async page component by awaiting its resolved tree. */
async function renderPage(id = "batch-1") {
  render(
    await BatchDetail({
      params: Promise.resolve({ id }),
      // The page ignores searchParams, but PageProps requires it.
      searchParams: Promise.resolve({}),
    }),
  );
}

beforeEach(() => {
  auth.mockResolvedValue({ user: { id: "user-123" } });
  getBatch.mockReset();
  listBatchFiles.mockReset();
  listBatchFiles.mockResolvedValue([]);
  fetchResultsWorkbook.mockReset();
  fetchResultsWorkbook.mockResolvedValue(new Uint8Array([1, 2, 3]));
  parseWorkbook.mockReset();
  // Default: first sheet has two columns/one row; no Abundances sheet unless a
  // test opts in. Individual tests override via stubWorkbook.
  parseWorkbook.mockReturnValue(stubWorkbook({}));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("BatchDetail page", () => {
  it("passes the session user id and route id through to getBatch", async () => {
    auth.mockResolvedValue({ user: { id: "google-sub-xyz" } });
    getBatch.mockResolvedValue(makeBatch());

    await renderPage("batch-42");

    expect(getBatch).toHaveBeenCalledWith("google-sub-xyz", "batch-42");
  });

  it("uses the batch's name as the page title (not a second 'Batch')", async () => {
    getBatch.mockResolvedValue(makeBatch({ name: "Autumn run" }));

    await renderPage();

    // The page <h1> is the batch name; the card heading stays "Batch".
    expect(
      screen.getByRole("heading", { level: 1, name: "Autumn run" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 2, name: "Batch" }),
    ).toBeInTheDocument();
  });

  it("falls back to 'Batch' as the title when the name is empty", async () => {
    getBatch.mockResolvedValue(makeBatch({ name: "" }));

    await renderPage();

    expect(
      screen.getByRole("heading", { level: 1, name: "Batch" }),
    ).toBeInTheDocument();
  });

  it("renders the name, id, status, and formatted created date", async () => {
    getBatch.mockResolvedValue(
      makeBatch({ id: "abc-123", name: "Autumn run", status: "processed" }),
    );

    await renderPage();

    // Name appears in the card body (the title also shows it; scope to the <dd>).
    expect(screen.getByText("abc-123")).toBeInTheDocument();
    expect(screen.getByText("Processed")).toBeInTheDocument(); // badge label
    const time = screen.getByText("15 Jan 2026");
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("dateTime", "2026-01-15T09:30:00Z");
  });

  it("shows the error message as its own field when the batch errored", async () => {
    getBatch.mockResolvedValue(
      makeBatch({
        status: "error",
        error_message: "Row 42: unmapped feature id.",
      }),
    );

    await renderPage();

    // The failure reason is rendered in the card body. (The word "Error" also
    // appears as the status badge label, so assert via the unique message text
    // and its surrounding <dt>/<dd> row rather than a bare getByText("Error").)
    const message = screen.getByText("Row 42: unmapped feature id.");
    expect(message).toBeInTheDocument();
    // It sits in a labelled row: the row's <dt> reads "Error".
    const row = message.closest("div")!;
    expect(within(row).getByText("Error")).toBeInTheDocument();
  });

  it("omits the Error field for a non-error status (even if a message is present)", async () => {
    // error_message is only meaningful on the "error" status; the card gates on
    // the status, so a stray message on another status must not surface. (A
    // non-error status also means no "Error" badge label, so a leaked row would
    // be the only "Error" text — assert the message itself is absent.)
    getBatch.mockResolvedValue(
      makeBatch({ status: "processed", error_message: "stale value" }),
    );

    await renderPage();

    expect(screen.queryByText("stale value")).toBeNull();
    // And no "Error" text at all (neither a badge nor a row), since status is processed.
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("omits the Error field when an errored batch has no message", async () => {
    // Defensive: status "error" but a null/empty message shouldn't render an
    // empty row. The status badge still reads "Error", so "Error" appears
    // exactly once (the badge) and NO row <dt> is labelled "Error".
    getBatch.mockResolvedValue(
      makeBatch({ status: "error", error_message: null }),
    );

    await renderPage();

    // The only "Error" is the status badge (a <span>), not a row label.
    const matches = screen.getAllByText("Error");
    expect(matches).toHaveLength(1);
    expect(matches[0]!.tagName).toBe("SPAN");
    // No field row was added: nothing in the card is a <dt> reading "Error".
    expect(
      screen.queryByText("Error", { selector: "dt" }),
    ).toBeNull();
  });

  it("wires the Edit/Delete actions with the batch id and name", async () => {
    getBatch.mockResolvedValue(makeBatch({ id: "xyz-9", name: "Winter run" }));

    await renderPage();

    const actions = screen.getByTestId("detail-actions");
    expect(actions).toHaveAttribute("data-batch-id", "xyz-9");
    expect(actions).toHaveTextContent("Winter run");
  });

  it("fetches the batch files and renders the Files card with them", async () => {
    getBatch.mockResolvedValue(makeBatch({ id: "xyz-9" }));
    listBatchFiles.mockResolvedValue([]);

    await renderPage("xyz-9");

    expect(listBatchFiles).toHaveBeenCalledWith("user-123", "xyz-9");
    const filesCard = screen.getByTestId("files-card");
    expect(filesCard).toHaveAttribute("data-batch-id", "xyz-9");
    expect(filesCard).toHaveAttribute("data-state", "ok");
  });

  it("passes an error result to the Files card if files fail to load (page still renders)", async () => {
    getBatch.mockResolvedValue(makeBatch());
    listBatchFiles.mockRejectedValue(new Error("mf_service GET .../files failed: 500"));

    await renderPage();

    // The batch card still renders; only the Files card gets the error result.
    expect(screen.getByRole("heading", { level: 2, name: "Batch" })).toBeInTheDocument();
    expect(screen.getByTestId("files-card")).toHaveAttribute("data-state", "error");
  });

  it("fetches + opens the results workbook and renders the Annotations card for a processed batch", async () => {
    getBatch.mockResolvedValue(makeBatch({ id: "p-1", status: "processed" }));
    const bytes = new Uint8Array([9, 8, 7]);
    fetchResultsWorkbook.mockResolvedValue(bytes);
    // The page opens the workbook and reads its first sheet for Annotations.
    parseWorkbook.mockReturnValue(
      stubWorkbook({
        first: {
          header: ["compound", "score"],
          rows: [
            ["Alanine", "0.98"],
            ["Glycine", "0.91"],
          ],
        },
      }),
    );

    await renderPage("p-1");

    expect(fetchResultsWorkbook).toHaveBeenCalledWith("user-123", "p-1");
    // The fetched bytes are what gets opened (fetch → parse wiring).
    expect(parseWorkbook).toHaveBeenCalledWith(bytes);
    const card = screen.getByTestId("annotations-card");
    expect(card).toHaveAttribute("data-state", "ok");
    // The parsed first sheet drives the card: 2 columns, 2 rows.
    expect(card).toHaveAttribute("data-cols", "2");
    expect(card).toHaveAttribute("data-rows", "2");
  });

  it("renders the Abundances card (after Annotations) with one tab per abundance sheet", async () => {
    getBatch.mockResolvedValue(makeBatch({ status: "processed" }));
    parseWorkbook.mockReturnValue(
      stubWorkbook({
        sheets: {
          "abundances - Specie": {
            header: ["sample", "intensity"],
            rows: [["S1", "1200"]],
          },
          "abundances - Genus": {
            header: ["sample", "intensity"],
            rows: [["S1", "900"]],
          },
        },
      }),
    );

    await renderPage();

    const abundances = screen.getByTestId("abundances-card");
    expect(abundances).toHaveAttribute("data-state", "ok");
    // One tab per `abundances - <field>` sheet, labelled by the field.
    expect(abundances).toHaveAttribute("data-tabs", "2");
    expect(abundances).toHaveAttribute("data-fields", "Specie,Genus");
    // Opened the workbook once — every sheet comes from the single parse.
    expect(parseWorkbook).toHaveBeenCalledOnce();
  });

  it("omits the Abundances card when the workbook has no abundance sheets", async () => {
    getBatch.mockResolvedValue(makeBatch({ status: "processed" }));
    // Default stub: no extra sheets, so sheetNames() lists none.

    await renderPage();

    // Annotations still renders; Abundances is simply absent.
    expect(screen.getByTestId("annotations-card")).toBeInTheDocument();
    expect(screen.queryByTestId("abundances-card")).toBeNull();
  });

  it("renders the cards in order: Batch → Annotations → Abundances → Files", async () => {
    getBatch.mockResolvedValue(makeBatch({ status: "processed" }));
    parseWorkbook.mockReturnValue(
      stubWorkbook({
        sheets: { "abundances - Specie": { header: ["s"], rows: [["1"]] } },
      }),
    );

    await renderPage();

    const order = [
      screen.getByRole("heading", { level: 2, name: "Batch" }),
      screen.getByTestId("annotations-card"),
      screen.getByTestId("abundances-card"),
      screen.getByTestId("files-card"),
    ];
    // Each node must come before the next in document order.
    for (let i = 0; i < order.length - 1; i++) {
      expect(
        order[i]!.compareDocumentPosition(order[i + 1]!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it.each(["creating", "created", "processing", "error"] as const)(
    "does not render the Annotations/Abundances cards (or fetch) for a %s batch",
    async (status) => {
      getBatch.mockResolvedValue(makeBatch({ status }));

      await renderPage();

      expect(screen.queryByTestId("annotations-card")).toBeNull();
      expect(screen.queryByTestId("abundances-card")).toBeNull();
      expect(fetchResultsWorkbook).not.toHaveBeenCalled();
    },
  );

  it("passes an error result to both result cards if the fetch fails (page still renders)", async () => {
    getBatch.mockResolvedValue(makeBatch({ status: "processed" }));
    fetchResultsWorkbook.mockRejectedValue(
      new Error("mf_service GET .../files/massflowai.xlsx failed: 500"),
    );

    await renderPage();

    // The batch + files cards still render; the result cards degrade to error.
    expect(screen.getByRole("heading", { level: 2, name: "Batch" })).toBeInTheDocument();
    expect(screen.getByTestId("files-card")).toBeInTheDocument();
    expect(screen.getByTestId("annotations-card")).toHaveAttribute(
      "data-state",
      "error",
    );
    expect(screen.getByTestId("abundances-card")).toHaveAttribute(
      "data-state",
      "error",
    );
  });

  it("re-throws Next's hanging-promise rejection from a fetch catch (doesn't degrade)", async () => {
    // Under PPR a still-in-flight fetch() is rejected with an internal
    // control-flow error (digest `HANGING_PROMISE_REJECTION`) when the prerender
    // completes. The page's fetch catches must let it propagate (via
    // unstable_rethrow) rather than swallow it into a card error state.
    getBatch.mockResolvedValue(makeBatch({ status: "processed" }));
    const hangingPromise = Object.assign(
      new Error("During prerendering, fetch() rejects when the prerender is complete."),
      { digest: "HANGING_PROMISE_REJECTION" },
    );
    fetchResultsWorkbook.mockRejectedValue(hangingPromise);

    await expect(renderPage()).rejects.toBe(hangingPromise);
  });

  it("calls notFound() when mf_service returns 404 (absent/other user's batch)", async () => {
    getBatch.mockRejectedValue(new BatchNotFoundError("missing"));

    await expect(renderPage("missing")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("calls notFound() when the session has no user id (and never fetches)", async () => {
    auth.mockResolvedValue({ user: {} });

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getBatch).not.toHaveBeenCalled();
  });

  it("re-throws a non-404 failure (so the error boundary shows, not a 404)", async () => {
    // A transient backend error must NOT be mislabelled as not-found.
    getBatch.mockRejectedValue(
      new Error("mf_service GET /batches/batch-1 failed: 500"),
    );

    await expect(renderPage()).rejects.toThrow(/500/);
  });
});
