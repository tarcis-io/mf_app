import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AbundancesCard from "./abundances-card";

describe("AbundancesCard", () => {
  it("titles the card 'Abundances' with a decorative icon", () => {
    render(<AbundancesCard result={{ header: ["a"], rows: [["1"]] }} />);

    const heading = screen.getByRole("heading", { name: "Abundances" });
    expect(heading.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders a table with the sheet header as column headers, in sheet order", () => {
    render(
      <AbundancesCard
        result={{
          header: ["Feature", "Sample A", "Sample B"],
          rows: [["42", "1200", "980"]],
        }}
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
        result={{
          header: ["Feature", "Sample A"],
          rows: [
            ["42", "1200"],
            ["43", "980"],
          ],
        }}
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
    render(
      <AbundancesCard result={{ header: ["a"], rows: [["1"], ["2"], ["3"]] }} />,
    );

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

  it("shows an empty state when the file has no columns", () => {
    render(<AbundancesCard result={{ header: [], rows: [] }} />);

    expect(screen.getByText("No abundances.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders the header but notes no rows when columns exist without data", () => {
    render(
      <AbundancesCard result={{ header: ["Feature", "Sample A"], rows: [] }} />,
    );

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getByText(/no abundance rows/i)).toBeInTheDocument();
  });
});
