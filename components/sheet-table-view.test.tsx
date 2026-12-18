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

/** A sheet that supports grouping (has the three required columns). */
const GROUPABLE = {
  header: ["Feature ID", "Compound MZmine", "SMILES MZmine", "Score MZmine", "Adduct"],
  rows: [
    ["234", "caffeine", "C8H10", "0.5", "M+H"],
    ["123", "caffeine", "C8H10", "0.9", "M+H"],
    ["345", "caffeine", "C8H10", "0.7", "M+Na"],
    ["999", "glucose", "C6H12O6", "0.8", "M-H"],
  ],
};

/** Open the card-level filter dialog and toggle "Group the Feature IDs" on. */
function enableGrouping() {
  fireEvent.click(screen.getByRole("button", { name: "Filters" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: /group the feature ids/i }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
}

describe("SheetTableView", () => {
  it("shows an enabled card filter button when the sheet can be grouped", () => {
    renderView(GROUPABLE);
    expect(screen.getByRole("button", { name: "Filters" })).toBeEnabled();
  });

  it("still shows the card filter button when no card filter applies, but disabled", () => {
    renderView({
      header: ["sample", "intensity"],
      rows: [["S1", "1200"]],
    });

    const button = screen.getByRole("button", { name: "Filters" });
    expect(button).toBeInTheDocument();
    expect(button).toBeDisabled();
    // Disabled → can't open the dialog (no grouping toggle reachable).
    fireEvent.click(button);
    expect(
      screen.queryByRole("checkbox", { name: /group the feature ids/i }),
    ).toBeNull();
  });

  it("disables the button when a sheet has data but lacks the grouping columns", () => {
    // Has a table (so SheetTableView renders) but no Feature ID column → disabled.
    renderView({
      header: ["Compound MZmine", "SMILES MZmine"],
      rows: [["caffeine", "C8H10"]],
    });
    expect(screen.getByRole("button", { name: "Filters" })).toBeDisabled();
  });

  it("renders the table ungrouped until the filter is turned on", () => {
    renderView(GROUPABLE);
    expect(dataRows()).toHaveLength(4);
    // The combined-id cell only appears once grouping is on.
    expect(screen.queryByText("123, 234, 345")).toBeNull();
  });

  it("groups rows that share Compound + SMILES when the filter is enabled", () => {
    renderView(GROUPABLE);

    enableGrouping();

    // Three caffeine rows collapse into one; glucose stays → 2 rows.
    expect(dataRows()).toHaveLength(2);
    expect(screen.getByText("123, 234, 345")).toBeInTheDocument();
  });

  it("flags conflicting merged cells (red) and leaves agreed cells unflagged", () => {
    renderView(GROUPABLE);

    enableGrouping();

    // Representative is the max-score row (0.9); Score and Adduct disagree, so
    // those merged cells carry the conflict marker; the shared Compound does not.
    const conflictNote = "Grouped rows had different values here";
    expect(screen.getByText("0.9")).toHaveAttribute("title", conflictNote);
    expect(screen.getByText("M+H")).toHaveAttribute("title", conflictNote);
    expect(screen.getByText("caffeine")).not.toHaveAttribute("title");
  });

  it("marks the filter button active while grouping is on and clears it", () => {
    renderView(GROUPABLE);

    const button = screen.getByRole("button", { name: "Filters" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    enableGrouping();
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(dataRows()).toHaveLength(2);

    // Reopen and Clear.
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(dataRows()).toHaveLength(4);
  });

  it("labels the grouping toggle 'Group the Feature IDs'", () => {
    renderView(GROUPABLE);
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));

    expect(
      screen.getByRole("checkbox", { name: /group the feature ids/i }),
    ).toBeInTheDocument();
  });
});
