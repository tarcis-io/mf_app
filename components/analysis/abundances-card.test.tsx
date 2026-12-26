import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AbundancesCard, { type AbundancesResult } from "./abundances-card";

/** A single-field result — the common case for the non-tab assertions. */
function oneTab(
  header: string[],
  rows: string[][],
  field = "Sample Type",
): AbundancesResult {
  return { tabs: [{ field, sheet: { header, rows } }] };
}

/** A two-field result with distinct data per field, for the tab assertions. */
const TWO_FIELDS: AbundancesResult = {
  tabs: [
    { field: "Sample Type", sheet: { header: ["sample"], rows: [["111"]] } },
    { field: "Genus", sheet: { header: ["sample"], rows: [["222"]] } },
  ],
};

describe("AbundancesCard", () => {
  it("titles the card 'Abundances' with a decorative icon", () => {
    render(<AbundancesCard result={oneTab(["a"], [["1"]])} />);

    const heading = screen.getByRole("heading", { name: "Abundances" });
    expect(heading.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders a table with the sheet header as column headers, in sheet order", () => {
    render(
      <AbundancesCard
        result={oneTab(["Feature", "Sample A", "Sample B"], [["42", "1200", "980"]])}
      />,
    );

    const columns = screen
      .getAllByRole("columnheader")
      .map((th) => th.textContent);
    expect(columns).toEqual(["Feature", "Sample A", "Sample B"]);
  });

  it("renders one table row per data row with its cell values", () => {
    render(
      <AbundancesCard
        result={oneTab(
          ["Feature", "Sample A"],
          [
            ["42", "1200"],
            ["43", "980"],
          ],
        )}
      />,
    );

    const bodyRows = within(screen.getByRole("table"))
      .getAllByRole("row")
      .filter((r) => within(r).queryAllByRole("cell").length > 0);
    expect(bodyRows).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "1200" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "980" })).toBeInTheDocument();
  });

  it("shows a row count (pluralized)", () => {
    render(<AbundancesCard result={oneTab(["a"], [["1"], ["2"], ["3"]])} />);

    expect(screen.getByText("3 rows")).toBeInTheDocument();
  });

  it("shows an error state (not a throw) when abundances failed to load", () => {
    render(<AbundancesCard result={{ error: true }} />);

    expect(screen.getByText(/couldn't load abundances/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    // The title still renders — only the body degrades.
    expect(
      screen.getByRole("heading", { name: "Abundances" }),
    ).toBeInTheDocument();
  });

  it("shows an empty state (and no tabs) when there are no abundance sheets", () => {
    render(<AbundancesCard result={{ tabs: [] }} />);

    expect(screen.getByText("No abundances.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("renders the header but notes no rows when a field's sheet has columns without data", () => {
    render(<AbundancesCard result={oneTab(["Feature", "Sample A"], [])} />);

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getByText(/no abundance rows/i)).toBeInTheDocument();
  });

  it("shows one tab per field, labelled by the field, with the first selected", () => {
    render(<AbundancesCard result={TWO_FIELDS} />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Sample Type", "Genus"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    // The first field's data is shown initially.
    expect(screen.getByRole("cell", { name: "111" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "222" })).toBeNull();
  });

  it("switches the table to another field's data when its tab is clicked", () => {
    render(<AbundancesCard result={TWO_FIELDS} />);

    fireEvent.click(screen.getByRole("tab", { name: "Genus" }));

    expect(screen.getByRole("cell", { name: "222" })).toBeInTheDocument();
    expect(screen.queryByRole("cell", { name: "111" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Genus" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("moves between tabs with the arrow keys (roving tabindex)", () => {
    render(<AbundancesCard result={TWO_FIELDS} />);

    const first = screen.getByRole("tab", { name: "Sample Type" });
    // Only the active tab is in the tab order; the rest are reachable by arrows.
    expect(first).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tab", { name: "Genus" })).toHaveAttribute(
      "tabindex",
      "-1",
    );

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });

    expect(screen.getByRole("cell", { name: "222" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Genus" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
