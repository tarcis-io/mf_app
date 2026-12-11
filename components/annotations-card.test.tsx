import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AnnotationsCard from "./annotations-card";

describe("AnnotationsCard", () => {
  it("titles the card 'Annotations' with a decorative icon", () => {
    render(<AnnotationsCard result={{ header: ["a"], rows: [["1"]] }} />);

    const heading = screen.getByRole("heading", { name: "Annotations" });
    expect(heading.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("renders a table with the sheet header as column headers, in sheet order", () => {
    render(
      <AnnotationsCard
        result={{
          header: ["Feature", "Compound", "Score"],
          rows: [["42", "Alanine", "0.98"]],
        }}
      />,
    );

    const columns = screen
      .getAllByRole("columnheader")
      .map((th) => th.textContent);
    expect(columns).toEqual(["Feature", "Compound", "Score"]);
  });

  it("renders one table row per data row with its cell values", () => {
    render(
      <AnnotationsCard
        result={{
          header: ["Feature", "Compound"],
          rows: [
            ["42", "Alanine"],
            ["43", "Glycine"],
          ],
        }}
      />,
    );

    // The data rows (excluding the header row).
    const bodyRows = within(screen.getByRole("table"))
      .getAllByRole("row")
      .filter((r) => within(r).queryAllByRole("cell").length > 0);
    expect(bodyRows).toHaveLength(2);
    expect(screen.getByRole("cell", { name: "Alanine" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Glycine" })).toBeInTheDocument();
  });

  it("shows a row count (pluralized)", () => {
    render(
      <AnnotationsCard
        result={{
          header: ["a"],
          rows: [["1"], ["2"], ["3"]],
        }}
      />,
    );

    expect(screen.getByText("3 rows")).toBeInTheDocument();
  });

  it("uses the singular 'row' for a single data row", () => {
    render(<AnnotationsCard result={{ header: ["a"], rows: [["1"]] }} />);

    expect(screen.getByText("1 row")).toBeInTheDocument();
  });

  it("shows an error state (not a throw) when annotations failed to load", () => {
    render(<AnnotationsCard result={{ error: true }} />);

    expect(
      screen.getByText(/couldn't load annotations/i),
    ).toBeInTheDocument();
    // No table is rendered in the error state.
    expect(screen.queryByRole("table")).toBeNull();
    // The title still renders — only the body degrades.
    expect(
      screen.getByRole("heading", { name: "Annotations" }),
    ).toBeInTheDocument();
  });

  it("shows an empty state when the file has no columns", () => {
    render(<AnnotationsCard result={{ header: [], rows: [] }} />);

    expect(screen.getByText("No annotations.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders the header but notes no rows when columns exist without data", () => {
    render(
      <AnnotationsCard result={{ header: ["Feature", "Compound"], rows: [] }} />,
    );

    // The header is still shown (the schema), with an explicit no-rows note.
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(screen.getByText(/no annotation rows/i)).toBeInTheDocument();
  });
});
