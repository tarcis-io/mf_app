import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// @nivo/pie needs a measured container (ResizeObserver) to render, which jsdom
// lacks — and the pie itself isn't what we're testing (that's the library's
// job). Stub it with a probe that surfaces the data it was handed, so we can
// assert our distribution flows into the chart.
vi.mock("@nivo/pie", () => ({
  ResponsivePie: ({ data }: { data: { id: string; value: number }[] }) => (
    <div
      data-testid="pie"
      data-slices={data.map((datum) => `${datum.id}=${datum.value}`).join("|")}
    />
  ),
}));

import AnnotationClassCharts from "./annotation-class-charts";

const ALL_COLUMNS = [
  "Feature ID",
  "NPClassifier Pathway",
  "NPClassifier Superclass",
  "NPClassifier Class",
];

describe("AnnotationClassCharts", () => {
  it("renders one titled card per present NPClassifier column", () => {
    render(
      <AnnotationClassCharts
        header={ALL_COLUMNS}
        rows={[["1", "Carbohydrates", "Sugars", "Monosaccharides"]]}
      />,
    );

    expect(
      screen.getByRole("group", { name: "NPClassifier Pathway" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "NPClassifier Superclass" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "NPClassifier Class" }),
    ).toBeInTheDocument();
  });

  it("counts each value and shows the tally in the card's legend", () => {
    // The spec example: feature ids 123/234/235 → Carbohydrates, 667/567 → Fatty acids.
    const header = ["Feature ID", "NPClassifier Pathway"];
    const rows = [
      ["123", "Carbohydrates"],
      ["234", "Carbohydrates"],
      ["235", "Carbohydrates"],
      ["667", "Fatty acids"],
      ["567", "Fatty acids"],
    ];

    render(<AnnotationClassCharts header={header} rows={rows} />);

    const card = screen.getByRole("group", { name: "NPClassifier Pathway" });
    expect(within(card).getByText("Carbohydrates")).toBeInTheDocument();
    expect(within(card).getByText("3")).toBeInTheDocument();
    expect(within(card).getByText("Fatty acids")).toBeInTheDocument();
    expect(within(card).getByText("2")).toBeInTheDocument();
  });

  it("feeds the computed distribution to the nivo pie (largest first)", () => {
    render(
      <AnnotationClassCharts
        header={["NPClassifier Pathway"]}
        rows={[["Alkaloids"], ["Alkaloids"], ["Terpenes"]]}
      />,
    );

    const card = screen.getByRole("group", { name: "NPClassifier Pathway" });
    expect(within(card).getByTestId("pie")).toHaveAttribute(
      "data-slices",
      "Alkaloids=2|Terpenes=1",
    );
  });

  it("omits a column that isn't present", () => {
    render(
      <AnnotationClassCharts
        header={["Feature ID", "NPClassifier Pathway"]}
        rows={[["1", "Alkaloids"]]}
      />,
    );

    expect(
      screen.getByRole("group", { name: "NPClassifier Pathway" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("group", { name: "NPClassifier Superclass" }),
    ).toBeNull();
    expect(
      screen.queryByRole("group", { name: "NPClassifier Class" }),
    ).toBeNull();
  });

  it("matches the column name case-insensitively", () => {
    render(
      <AnnotationClassCharts
        header={["npclassifier pathway"]}
        rows={[["Terpenes"]]}
      />,
    );

    expect(
      screen.getByRole("group", { name: "NPClassifier Pathway" }),
    ).toBeInTheDocument();
  });

  it("renders nothing when none of the columns are present", () => {
    const { container } = render(
      <AnnotationClassCharts header={["Compound", "Score"]} rows={[["a", "1"]]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when there are no (filtered) rows", () => {
    const { container } = render(
      <AnnotationClassCharts header={ALL_COLUMNS} rows={[]} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows a 'No values' note for a present column that's blank on every row", () => {
    render(
      <AnnotationClassCharts
        header={["NPClassifier Pathway", "NPClassifier Superclass"]}
        rows={[["Polyketides", ""]]}
      />,
    );

    const superclass = screen.getByRole("group", {
      name: "NPClassifier Superclass",
    });
    expect(within(superclass).getByText(/no values/i)).toBeInTheDocument();
  });
});
