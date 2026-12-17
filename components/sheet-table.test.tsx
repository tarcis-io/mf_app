import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import SheetTable from "./sheet-table";

/** Open the filter dialog for the column whose header label is `name`. */
function openColumnFilter(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Filter ${name}` }));
}

/** The visible data rows (table rows that contain cells, i.e. not the header row). */
function dataRows() {
  return within(screen.getByRole("table"))
    .getAllByRole("row")
    .filter((r) => within(r).queryAllByRole("cell").length > 0);
}

describe("SheetTable", () => {
  it("renders a filter button for every column header", () => {
    render(
      <SheetTable
        header={["Compound", "Score"]}
        rows={[["Alanine", "0.98"]]}
        noRowsText="No rows."
      />,
    );

    expect(
      screen.getByRole("button", { name: "Filter Compound" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Filter Score" }),
    ).toBeInTheDocument();
  });

  it("labels the filter button for a blank header by its position", () => {
    render(
      <SheetTable header={["", "Score"]} rows={[["x", "1"]]} noRowsText="No rows." />,
    );

    // The first header cell is blank, so its control falls back to "Column 1".
    expect(
      screen.getByRole("button", { name: "Filter Column 1" }),
    ).toBeInTheDocument();
  });

  it("opens a per-column dialog titled for that column", () => {
    render(
      <SheetTable
        header={["Compound", "Score"]}
        rows={[["Alanine", "0.98"]]}
        noRowsText="No rows."
      />,
    );

    openColumnFilter("Score");

    expect(
      screen.getByRole("heading", { name: "Filter: Score" }),
    ).toBeInTheDocument();
    // The checkbox names the column in its hint.
    expect(screen.getByRole("checkbox", { name: /only rows with a value/i })).toBeInTheDocument();
  });

  it("filters out rows whose cell in the chosen column is empty", () => {
    render(
      <SheetTable
        header={["Compound", "Score"]}
        rows={[
          ["Alanine", "0.98"],
          ["Glycine", ""], // no Score
          ["Serine", "   "], // whitespace-only counts as empty
        ]}
        noRowsText="No rows."
      />,
    );

    expect(dataRows()).toHaveLength(3);

    openColumnFilter("Score");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));

    // Only the row with a real Score value survives.
    expect(dataRows()).toHaveLength(1);
    expect(screen.getByRole("cell", { name: "Alanine" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "Glycine" })).toBeNull();
    expect(screen.queryByRole("cell", { name: "Serine" })).toBeNull();
  });

  it("combines filters across columns (a row must pass all of them)", () => {
    render(
      <SheetTable
        header={["A", "B"]}
        rows={[
          ["1", "x"], // passes both
          ["2", ""], // fails B
          ["", "y"], // fails A
        ]}
        noRowsText="No rows."
      />,
    );

    openColumnFilter("A");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    openColumnFilter("B");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));

    // Only the row non-empty in both A and B remains.
    expect(dataRows()).toHaveLength(1);
    expect(screen.getByRole("cell", { name: "x" })).toBeInTheDocument();
  });

  it("marks a column's filter button as active while its filter is on", () => {
    render(
      <SheetTable header={["Score"]} rows={[["0.9"], [""]]} noRowsText="No rows." />,
    );

    const button = screen.getByRole("button", { name: "Filter Score" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    openColumnFilter("Score");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));

    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("clears a column's filter via the Clear button", () => {
    render(
      <SheetTable header={["Score"]} rows={[["0.9"], [""]]} noRowsText="No rows." />,
    );

    openColumnFilter("Score");
    const checkbox = screen.getByRole("checkbox", { name: /only rows with a value/i });
    fireEvent.click(checkbox);
    expect(dataRows()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(checkbox).not.toBeChecked();
    expect(dataRows()).toHaveLength(2);
  });

  it("disables Clear when the column has no active filter", () => {
    render(<SheetTable header={["Score"]} rows={[["0.9"]]} noRowsText="No rows." />);

    openColumnFilter("Score");
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("shows a plain row count with no active filter and a 'of total' count when filtering", () => {
    render(
      <SheetTable
        header={["Score"]}
        rows={[["0.9"], ["0.8"], [""]]}
        noRowsText="No rows."
      />,
    );

    // No filter yet.
    expect(screen.getByText("3 rows")).toBeInTheDocument();

    openColumnFilter("Score");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));

    // Two of the three rows have a Score.
    expect(screen.getByText("2 of 3 rows")).toBeInTheDocument();
  });

  it("shows a no-match note when a filter hides every row", () => {
    render(
      <SheetTable header={["Score"]} rows={[[""], ["   "]]} noRowsText="No rows." />,
    );

    openColumnFilter("Score");
    fireEvent.click(screen.getByRole("checkbox", { name: /only rows with a value/i }));

    expect(screen.getByText(/no rows match the filters/i)).toBeInTheDocument();
    expect(dataRows()).toHaveLength(0);
  });

  it("shows the no-rows note (not a filter message) when the sheet has no data rows", () => {
    render(<SheetTable header={["Score"]} rows={[]} noRowsText="No score rows." />);

    expect(screen.getByText("No score rows.")).toBeInTheDocument();
  });
});
