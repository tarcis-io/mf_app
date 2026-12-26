import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import SheetTableView from "./sheet-table-view";

/** Render the view with sensible defaults; override header/rows per test. */
function renderView(props: { header: string[]; rows: string[][] }) {
  render(
    <SheetTableView
      id="sheet"
      title="Annotations"
      icon={<svg aria-hidden="true" />}
      header={props.header}
      rows={props.rows}
      noRowsText="No rows."
    />,
  );
}

/** The visible data rows (table rows that contain cells). */
function dataRows() {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .filter((r) => within(r).queryAllByRole("cell").length > 0);
}

const MZMINE_TOGGLE = /group the feature ids - mzmine/i;
const GNPS_TOGGLE = /group the feature ids - gnps/i;

/** A sheet groupable by the MZmine columns only. */
const MZMINE_GROUPABLE = {
  header: ["Feature ID", "Compound MZmine", "SMILES MZmine", "Score MZmine", "Adduct"],
  rows: [
    ["234", "caffeine", "C8H10", "0.5", "M+H"],
    ["123", "caffeine", "C8H10", "0.9", "M+H"],
    ["345", "caffeine", "C8H10", "0.7", "M+Na"],
    ["999", "glucose", "C6H12O6", "0.8", "M-H"],
  ],
};

/**
 * A sheet with both MZmine and GNPS columns, built so the three groupings differ:
 *   - MZmine only  → merges 1,2,3 (shared MZmine key) → "1, 2, 3"
 *   - GNPS only    → merges 1,2,4 (shared GNPS key)    → "1, 2, 4"
 *   - both (all 4) → merges only 1,2                    → "1, 2"
 */
const BOTH_GROUPABLE = {
  header: [
    "Feature ID",
    "Compound MZmine",
    "SMILES MZmine",
    "Compound GNPS",
    "SMILES GNPS",
  ],
  rows: [
    ["1", "mzA", "smA", "gX", "sgX"],
    ["2", "mzA", "smA", "gX", "sgX"], // identical to row 1 on all four keys
    ["3", "mzA", "smA", "gY", "sgY"], // same MZmine key, different GNPS key
    ["4", "mzB", "smB", "gX", "sgX"], // different MZmine key, same GNPS key
  ],
};

/** Open the card-level filter dialog. */
function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
}

/** Open the dialog, turn on the MZmine grouping, and close. */
function enableMzmineGrouping() {
  openDialog();
  fireEvent.click(screen.getByRole("checkbox", { name: MZMINE_TOGGLE }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
}

/** Open a column's per-column filter, type into its "Contains text" field, and close. */
function columnContains(columnName: string, text: string) {
  fireEvent.click(screen.getByRole("button", { name: `Filter ${columnName}` }));
  fireEvent.change(screen.getByRole("textbox", { name: /contains text/i }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
}

describe("SheetTableView", () => {
  it("shows an enabled card filter button when the sheet can be grouped", () => {
    renderView(MZMINE_GROUPABLE);
    expect(screen.getByRole("button", { name: "Filters" })).toBeEnabled();
  });

  it("renders the optional toolbar above the table (e.g. the abundances tabs)", () => {
    render(
      <SheetTableView
        id="sheet"
        title="Abundances"
        icon={<svg aria-hidden="true" />}
        header={["sample", "intensity"]}
        rows={[["S1", "1200"]]}
        noRowsText="No rows."
        toolbar={<div data-testid="toolbar">tabs</div>}
      />,
    );

    const toolbar = screen.getByTestId("toolbar");
    const table = screen.getByRole("table");
    // Present, and before the table in document order.
    expect(
      toolbar.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("still shows the card filter button when no card filter applies, but disabled", () => {
    renderView({ header: ["sample", "intensity"], rows: [["S1", "1200"]] });

    const button = screen.getByRole("button", { name: "Filters" });
    expect(button).toBeInTheDocument();
    expect(button).toBeDisabled();
    // Disabled → can't open the dialog (no grouping toggle reachable).
    fireEvent.click(button);
    expect(screen.queryByRole("checkbox", { name: MZMINE_TOGGLE })).toBeNull();
  });

  it("disables the button when a sheet has data but lacks the grouping columns", () => {
    renderView({
      header: ["Compound MZmine", "SMILES MZmine"], // no Feature ID
      rows: [["caffeine", "C8H10"]],
    });
    expect(screen.getByRole("button", { name: "Filters" })).toBeDisabled();
  });

  it("renames the MZmine toggle and only offers the groupings the sheet supports", () => {
    renderView(MZMINE_GROUPABLE);
    openDialog();

    expect(screen.getByRole("checkbox", { name: MZMINE_TOGGLE })).toBeInTheDocument();
    // No GNPS columns → the GNPS grouping isn't offered.
    expect(screen.queryByRole("checkbox", { name: GNPS_TOGGLE })).toBeNull();
  });

  it("renders the table ungrouped until a grouping is turned on", () => {
    renderView(MZMINE_GROUPABLE);
    expect(dataRows()).toHaveLength(4);
    expect(screen.queryByText("123, 234, 345")).toBeNull();
  });

  it("groups by MZmine columns when that grouping is enabled", () => {
    renderView(MZMINE_GROUPABLE);

    enableMzmineGrouping();

    expect(dataRows()).toHaveLength(2);
    expect(screen.getByText("123, 234, 345")).toBeInTheDocument();
  });

  it("counts grouping as a filter in the footer (X of Y rows)", () => {
    renderView(MZMINE_GROUPABLE);

    // Ungrouped: the plain total of the four source rows.
    expect(screen.getByText("4 rows")).toBeInTheDocument();

    enableMzmineGrouping();

    // Grouped 4 → 2, shown against the original total rather than as its own.
    expect(screen.getByText("2 of 4 rows")).toBeInTheDocument();
    expect(screen.queryByText("2 rows")).toBeNull();
  });

  it("flags conflicting merged cells (red) and leaves agreed cells unflagged", () => {
    renderView(MZMINE_GROUPABLE);

    enableMzmineGrouping();

    const conflictNote = "Grouped rows had different values here";
    expect(screen.getByText("0.9")).toHaveAttribute("title", conflictNote);
    expect(screen.getByText("M+H")).toHaveAttribute("title", conflictNote);
    expect(screen.getByText("caffeine")).not.toHaveAttribute("title");
  });

  it("marks the filter button active while a grouping is on and clears it", () => {
    renderView(MZMINE_GROUPABLE);

    const button = screen.getByRole("button", { name: "Filters" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    enableMzmineGrouping();
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(dataRows()).toHaveLength(2);

    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(dataRows()).toHaveLength(4);
  });

  it("clears the active grouping when fresh data arrives (navigating back re-fetches)", () => {
    const view = (rows: string[][]) => (
      <SheetTableView
        id="sheet"
        title="Annotations"
        icon={<svg aria-hidden="true" />}
        header={MZMINE_GROUPABLE.header}
        rows={rows}
        noRowsText="No rows."
      />
    );
    const { rerender } = render(view(MZMINE_GROUPABLE.rows));

    enableMzmineGrouping();
    const button = screen.getByRole("button", { name: "Filters" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("123, 234, 345")).toBeInTheDocument();

    // A new rows array (fresh reference) stands in for the page re-fetching on
    // return; the grouping should reset like the per-column filters do.
    rerender(view(MZMINE_GROUPABLE.rows.map((row) => [...row])));

    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("123, 234, 345")).toBeNull();
    expect(dataRows()).toHaveLength(4);
  });

  it("applies per-column filters on top of grouping, counting against the original total", () => {
    renderView(MZMINE_GROUPABLE);

    enableMzmineGrouping();
    expect(screen.getByText("2 of 4 rows")).toBeInTheDocument();

    // Narrow the grouped table further by a per-column filter.
    columnContains("Compound MZmine", "caffeine");

    // Only the caffeine group survives; the count is still against the 4 sources.
    expect(screen.getByText("1 of 4 rows")).toBeInTheDocument();
  });

  it("keeps per-column filters when a grouping is toggled (only a data reload clears them)", () => {
    renderView(MZMINE_GROUPABLE);

    columnContains("Compound MZmine", "caffeine");
    expect(dataRows()).toHaveLength(3); // the three caffeine rows; glucose filtered out

    enableMzmineGrouping();

    // The column filter is preserved across the toggle: the caffeine rows are now
    // one group and glucose is still filtered out.
    expect(dataRows()).toHaveLength(1);
    expect(screen.getByText("123, 234, 345")).toBeInTheDocument();
  });

  it("resets per-column filters when fresh data arrives (navigating back re-fetches)", () => {
    const view = (rows: string[][]) => (
      <SheetTableView
        id="sheet"
        title="Annotations"
        icon={<svg aria-hidden="true" />}
        header={MZMINE_GROUPABLE.header}
        rows={rows}
        noRowsText="No rows."
      />
    );
    const { rerender } = render(view(MZMINE_GROUPABLE.rows));

    columnContains("Compound MZmine", "glucose");
    expect(dataRows()).toHaveLength(1);

    // A new rows array (fresh reference) stands in for the page re-fetching on
    // return; the per-column filter should clear, like the card filters do.
    rerender(view(MZMINE_GROUPABLE.rows.map((row) => [...row])));

    expect(dataRows()).toHaveLength(4);
  });

  describe("with both MZmine and GNPS groupings available", () => {
    it("offers both toggles", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      expect(screen.getByRole("checkbox", { name: MZMINE_TOGGLE })).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: GNPS_TOGGLE })).toBeInTheDocument();
    });

    it("groups by the GNPS columns when only the GNPS toggle is chosen", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();
      fireEvent.click(screen.getByRole("checkbox", { name: GNPS_TOGGLE }));

      // GNPS key X merges rows 1, 2 and 4; row 3 (key Y) stays.
      expect(screen.getByText("1, 2, 4")).toBeInTheDocument();
      expect(screen.queryByText("1, 2, 3")).toBeNull(); // not the MZmine merge
    });

    it("keeps the toggles independent — both can be on at once", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      const mzmine = screen.getByRole("checkbox", { name: MZMINE_TOGGLE });
      const gnps = screen.getByRole("checkbox", { name: GNPS_TOGGLE });

      fireEvent.click(mzmine);
      fireEvent.click(gnps);

      // Selecting one no longer clears the other.
      expect(mzmine).toBeChecked();
      expect(gnps).toBeChecked();
    });

    it("combines on all four key columns when both toggles are on", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();
      fireEvent.click(screen.getByRole("checkbox", { name: MZMINE_TOGGLE }));
      fireEvent.click(screen.getByRole("checkbox", { name: GNPS_TOGGLE }));

      // Only rows 1 & 2 (identical on all four keys) merge; 3 and 4 stay apart.
      expect(screen.getByText("1, 2")).toBeInTheDocument();
      expect(screen.queryByText("1, 2, 3")).toBeNull(); // not the MZmine-only merge
      expect(screen.queryByText("1, 2, 4")).toBeNull(); // not the GNPS-only merge
      expect(dataRows()).toHaveLength(3);
    });

    it("describes each grouping in terms of its own source columns", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      // Includes the following word so a dropped space ("MZmineinto") is caught.
      expect(
        screen.getByText(/Compound MZmine and SMILES MZmine into one/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Compound GNPS and SMILES GNPS into one/i),
      ).toBeInTheDocument();
    });

    it("notes the combined behaviour only once more than one grouping is selected", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      const note = /matches all the selected groupings/i;
      expect(screen.queryByText(note)).toBeNull();

      // One selected → still no combined note.
      fireEvent.click(screen.getByRole("checkbox", { name: MZMINE_TOGGLE }));
      expect(screen.queryByText(note)).toBeNull();

      // Both selected → the note appears.
      fireEvent.click(screen.getByRole("checkbox", { name: GNPS_TOGGLE }));
      expect(screen.getByText(note)).toBeInTheDocument();
    });

    it("clears every active grouping when fresh data arrives", () => {
      const view = (rows: string[][]) => (
        <SheetTableView
          id="sheet"
          title="Annotations"
          icon={<svg aria-hidden="true" />}
          header={BOTH_GROUPABLE.header}
          rows={rows}
          noRowsText="No rows."
        />
      );
      const { rerender } = render(view(BOTH_GROUPABLE.rows));

      openDialog();
      fireEvent.click(screen.getByRole("checkbox", { name: MZMINE_TOGGLE }));
      fireEvent.click(screen.getByRole("checkbox", { name: GNPS_TOGGLE }));
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      rerender(view(BOTH_GROUPABLE.rows.map((row) => [...row])));

      const button = screen.getByRole("button", { name: "Filters" });
      expect(button).toHaveAttribute("aria-pressed", "false");
      // Reopening shows both toggles cleared.
      fireEvent.click(button);
      expect(screen.getByRole("checkbox", { name: MZMINE_TOGGLE })).not.toBeChecked();
      expect(screen.getByRole("checkbox", { name: GNPS_TOGGLE })).not.toBeChecked();
    });
  });
});
