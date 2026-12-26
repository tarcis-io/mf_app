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

  it("disambiguates the filter control when a column name repeats", () => {
    render(
      <SheetTable
        header={["Score", "Score"]}
        rows={[["1", "2"]]}
        noRowsText="No rows."
      />,
    );

    // Both columns are "Score"; each control's name gets a position suffix.
    expect(
      screen.getByRole("button", { name: "Filter Score (column 1)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Filter Score (column 2)" }),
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

  it("marks cells flagged by the conflicts grid and leaves the rest unmarked", () => {
    render(
      <SheetTable
        header={["A", "B"]}
        rows={[["keep", "flag"]]}
        conflicts={[[false, true]]}
        noRowsText="No rows."
      />,
    );

    expect(screen.getByText("flag")).toHaveAttribute(
      "title",
      "Grouped rows had different values here",
    );
    expect(screen.getByText("keep")).not.toHaveAttribute("title");
  });

  it("keeps conflict flags aligned with their rows after a column filter drops some", () => {
    // Row 0 (which gets filtered out) is flagged in column 0; the surviving
    // row 1 is flagged in column 1. If the conflict grid lost alignment with the
    // filtered rows, the survivor would show column 0 flagged instead.
    render(
      <SheetTable
        header={["Name", "Flag"]}
        rows={[
          ["drop", "keepA"],
          ["keepB", "flag"],
        ]}
        conflicts={[
          [true, false],
          [false, true],
        ]}
        noRowsText="No rows."
      />,
    );

    openColumnFilter("Name");
    fireEvent.change(screen.getByRole("textbox", { name: /contains text/i }), {
      target: { value: "keep" },
    });

    expect(dataRows()).toHaveLength(1);
    const note = "Grouped rows had different values here";
    // Survivor is row 1: its column-1 cell is flagged, column-0 is not.
    expect(screen.getByText("flag")).toHaveAttribute("title", note);
    expect(screen.getByText("keepB")).not.toHaveAttribute("title");
  });

  it("hands the filtered rows to the belowTable render prop", () => {
    // The summary slot (used by the Annotations charts) must reflect the
    // filtered view, not the full data.
    const seen: string[][][] = [];
    render(
      <SheetTable
        header={["Compound", "Score"]}
        rows={[
          ["Alanine", "0.9"],
          ["Glycine", ""],
        ]}
        noRowsText="No rows."
        belowTable={(filteredRows) => {
          seen.push(filteredRows);
          return <div data-testid="below">{filteredRows.length}</div>;
        }}
      />,
    );

    // Starts with every row.
    expect(screen.getByTestId("below")).toHaveTextContent("2");

    openColumnFilter("Score");
    fireEvent.click(
      screen.getByRole("checkbox", { name: /only rows with a value/i }),
    );

    // After filtering to rows that have a Score, the summary sees only that row.
    expect(screen.getByTestId("below")).toHaveTextContent("1");
    expect(seen[seen.length - 1]).toEqual([["Alanine", "0.9"]]);
  });

  describe("contains-text filter", () => {
    /** Type `text` into the open dialog's "Contains text" field. */
    function typeContains(text: string) {
      fireEvent.change(screen.getByRole("textbox", { name: /contains text/i }), {
        target: { value: text },
      });
    }

    it("keeps only rows whose cell contains the typed text (substring match)", () => {
      render(
        <SheetTable
          header={["Compound"]}
          rows={[["HELLO"], ["WORLD"], ["GOODBYE"]]}
          noRowsText="No rows."
        />,
      );

      openColumnFilter("Compound");
      typeContains("el"); // substring of HELLO, not of WORLD/GOODBYE

      expect(dataRows()).toHaveLength(1);
      expect(screen.getByRole("cell", { name: "HELLO" })).toBeInTheDocument();
    });

    it("ignores case: lowercase query matches an uppercase cell", () => {
      // The example from the spec: value "HELLO" contains the filter "el".
      render(
        <SheetTable header={["Compound"]} rows={[["HELLO"], ["WORLD"]]} noRowsText="No rows." />,
      );

      openColumnFilter("Compound");
      typeContains("el");

      expect(dataRows()).toHaveLength(1);
      expect(screen.getByRole("cell", { name: "HELLO" })).toBeInTheDocument();
    });

    it("ignores case the other way: uppercase query matches a lowercase cell", () => {
      render(
        <SheetTable header={["Compound"]} rows={[["hello"], ["world"]]} noRowsText="No rows." />,
      );

      openColumnFilter("Compound");
      typeContains("EL");

      expect(dataRows()).toHaveLength(1);
      expect(screen.getByRole("cell", { name: "hello" })).toBeInTheDocument();
    });

    it("marks the column active and clears the text via Clear", () => {
      render(
        <SheetTable header={["Compound"]} rows={[["Alanine"], ["Glycine"]]} noRowsText="No rows." />,
      );

      const button = screen.getByRole("button", { name: "Filter Compound" });
      expect(button).toHaveAttribute("aria-pressed", "false");

      openColumnFilter("Compound");
      typeContains("ala");
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(dataRows()).toHaveLength(1);

      fireEvent.click(screen.getByRole("button", { name: "Clear" }));

      expect(screen.getByRole("textbox", { name: /contains text/i })).toHaveValue("");
      expect(button).toHaveAttribute("aria-pressed", "false");
      expect(dataRows()).toHaveLength(2);
    });

    it("treats whitespace-only input as no filter", () => {
      render(
        <SheetTable header={["Compound"]} rows={[["Alanine"], ["Glycine"]]} noRowsText="No rows." />,
      );

      openColumnFilter("Compound");
      typeContains("   ");

      // Nothing is filtered, and the column reads as inactive.
      expect(dataRows()).toHaveLength(2);
      expect(
        screen.getByRole("button", { name: "Filter Compound" }),
      ).toHaveAttribute("aria-pressed", "false");
      // Clear stays enabled so the stray whitespace can be wiped.
      expect(screen.getByRole("button", { name: "Clear" })).toBeEnabled();
    });

    it("combines a contains filter with another column's non-empty filter", () => {
      render(
        <SheetTable
          header={["Compound", "Score"]}
          rows={[
            ["Alanine", "0.9"], // contains "al" AND has a Score
            ["Alanine", ""], // contains "al" but no Score
            ["Glycine", "0.8"], // has a Score but no "al"
          ]}
          noRowsText="No rows."
        />,
      );

      openColumnFilter("Compound");
      typeContains("al");
      fireEvent.click(screen.getByRole("button", { name: "Done" }));

      openColumnFilter("Score");
      fireEvent.click(
        screen.getByRole("checkbox", { name: /only rows with a value/i }),
      );

      expect(dataRows()).toHaveLength(1);
      expect(screen.getByText("1 of 3 rows")).toBeInTheDocument();
    });
  });
});
