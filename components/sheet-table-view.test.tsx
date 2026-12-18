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

/** A sheet with both MZmine and GNPS annotation columns, where the two groupings differ. */
const BOTH_GROUPABLE = {
  header: [
    "Feature ID",
    "Compound MZmine",
    "SMILES MZmine",
    "Compound GNPS",
    "SMILES GNPS",
  ],
  rows: [
    ["1", "mzA", "smA", "gX", "sgX"], // MZmine key A ; GNPS key X
    ["2", "mzA", "smA", "gY", "sgY"], // MZmine key A ; GNPS key Y
    ["3", "mzB", "smB", "gX", "sgX"], // MZmine key B ; GNPS key X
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

describe("SheetTableView", () => {
  it("shows an enabled card filter button when the sheet can be grouped", () => {
    renderView(MZMINE_GROUPABLE);
    expect(screen.getByRole("button", { name: "Filters" })).toBeEnabled();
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

  describe("with both MZmine and GNPS groupings available", () => {
    it("offers both toggles", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      expect(screen.getByRole("checkbox", { name: MZMINE_TOGGLE })).toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: GNPS_TOGGLE })).toBeInTheDocument();
    });

    it("groups by the GNPS columns when the GNPS toggle is chosen", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();
      fireEvent.click(screen.getByRole("checkbox", { name: GNPS_TOGGLE }));

      // GNPS key X merges rows 1 and 3; row 2 (key Y) stays.
      expect(screen.getByText("1, 3")).toBeInTheDocument();
      expect(screen.queryByText("1, 2")).toBeNull();
    });

    it("is mutually exclusive: choosing GNPS turns MZmine off", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      const mzmine = screen.getByRole("checkbox", { name: MZMINE_TOGGLE });
      const gnps = screen.getByRole("checkbox", { name: GNPS_TOGGLE });

      fireEvent.click(mzmine);
      expect(mzmine).toBeChecked();
      expect(screen.getByText("1, 2")).toBeInTheDocument(); // MZmine key A merge

      fireEvent.click(gnps);
      expect(gnps).toBeChecked();
      expect(mzmine).not.toBeChecked();
      // Now grouped by GNPS, not MZmine.
      expect(screen.getByText("1, 3")).toBeInTheDocument();
      expect(screen.queryByText("1, 2")).toBeNull();
    });

    it("describes each grouping in terms of its own source columns", () => {
      renderView(BOTH_GROUPABLE);
      openDialog();

      expect(
        screen.getByText(/Compound MZmine and SMILES MZmine/i),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Compound GNPS and SMILES GNPS/i),
      ).toBeInTheDocument();
    });
  });
});
