import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The dialog generates via generateReport (the module that will later build and
// download the report). Stub it so the test drives the dialog's own behavior —
// the in-flight UI and the config it hands off — without any real work. The
// action's placeholder behavior is covered in generate-report-action.test.ts.
const { generateReport } = vi.hoisted(() => ({ generateReport: vi.fn() }));
vi.mock("@/components/generate-report-action", () => ({ generateReport }));

import GenerateReportDialog from "./generate-report-dialog";

function dialogEl(): HTMLDialogElement {
  return document.querySelector("dialog") as HTMLDialogElement;
}

const ANNOTATION_COLUMNS = ["Compound", "SMILES", "Score"];
const ABUNDANCE_COLUMNS = ["Sample A", "Sample B"];

/** Render the (open) dialog; override the column lists or onClose per test. */
function renderDialog(
  overrides: {
    onClose?: () => void;
    annotationsColumns?: string[] | null;
    abundancesColumns?: string[] | null;
  } = {},
) {
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <GenerateReportDialog
      open
      onClose={onClose}
      batchId="batch-1"
      annotationsColumns={
        "annotationsColumns" in overrides
          ? (overrides.annotationsColumns ?? null)
          : ANNOTATION_COLUMNS
      }
      abundancesColumns={
        "abundancesColumns" in overrides
          ? (overrides.abundancesColumns ?? null)
          : ABUNDANCE_COLUMNS
      }
    />,
  );
  return { onClose };
}

const generateButton = () =>
  screen.getByRole("button", { name: /generate report/i });
const checkbox = (name: string) => screen.getByRole("checkbox", { name });

beforeEach(() => {
  generateReport.mockReset();
  generateReport.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GenerateReportDialog", () => {
  it("shows one section per available sheet, both unselected and collapsed", () => {
    renderDialog();

    expect(checkbox("Annotations")).not.toBeChecked();
    expect(checkbox("Abundances")).not.toBeChecked();
    // Nothing is expanded yet: no "Filtered" and no column checkboxes.
    expect(screen.queryByRole("checkbox", { name: "Filtered" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Compound" })).toBeNull();
  });

  it("omits a section whose sheet isn't available", () => {
    renderDialog({ abundancesColumns: null });

    expect(checkbox("Annotations")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Abundances" })).toBeNull();
  });

  it("expands a selected section: Filtered on by default, columns off by default", () => {
    renderDialog();

    fireEvent.click(checkbox("Annotations"));

    expect(checkbox("Filtered")).toBeChecked();
    for (const column of ANNOTATION_COLUMNS) {
      expect(checkbox(column)).not.toBeChecked();
    }
  });

  it("keeps Generate disabled until a selected section has at least one column", () => {
    renderDialog();

    // Nothing selected → need at least one section.
    expect(generateButton()).toBeDisabled();

    // Section on, but only the default "Filtered" (not a column) → still disabled.
    fireEvent.click(checkbox("Annotations"));
    expect(generateButton()).toBeDisabled();

    // A real column ticked → enabled.
    fireEvent.click(checkbox("Compound"));
    expect(generateButton()).toBeEnabled();
  });

  it("requires every selected section to contribute a column", () => {
    renderDialog();

    fireEvent.click(checkbox("Annotations"));
    fireEvent.click(checkbox("Compound"));
    expect(generateButton()).toBeEnabled();

    // Adding a second section with no column of its own disables Generate again.
    fireEvent.click(checkbox("Abundances"));
    expect(generateButton()).toBeDisabled();

    fireEvent.click(checkbox("Sample A"));
    expect(generateButton()).toBeEnabled();
  });

  it("hands generateReport the chosen configuration (only ticked columns, Filtered carried through) and closes", async () => {
    const { onClose } = renderDialog();

    fireEvent.click(checkbox("Annotations"));
    fireEvent.click(checkbox("Compound"));
    fireEvent.click(checkbox("Score")); // skip SMILES
    fireEvent.click(checkbox("Filtered")); // turn the modifier off

    fireEvent.click(generateButton());

    await vi.waitFor(() =>
      expect(generateReport).toHaveBeenCalledWith({
        batchId: "batch-1",
        sections: [
          {
            section: "annotations",
            filtered: false,
            columns: ["Compound", "Score"],
          },
        ],
      }),
    );
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("disables the inputs, shows a loading label, and pins the dialog while generating", async () => {
    // Hold generateReport unresolved so the in-flight UI persists through the
    // assertions (an immediately-resolving stub never shows the pending state).
    let resolve!: () => void;
    generateReport.mockReturnValue(
      new Promise<void>((r) => {
        resolve = r;
      }),
    );
    const { onClose } = renderDialog();

    fireEvent.click(checkbox("Annotations"));
    fireEvent.click(checkbox("Compound"));
    fireEvent.click(generateButton());

    // In flight: the button is relabelled + disabled, and the checkboxes and
    // Cancel disable — the same treatment "Download all" gives its own control.
    const generating = await screen.findByRole("button", {
      name: /generating/i,
    });
    expect(generating).toBeDisabled();
    // Busy like the "Download all" button: aria-busy + a spinning indicator.
    expect(generating).toHaveAttribute("aria-busy", "true");
    expect(generating.querySelector("svg.animate-spin")).not.toBeNull();
    expect(checkbox("Annotations")).toBeDisabled();
    expect(checkbox("Compound")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();

    // Pinned: a stray backdrop click must NOT close it mid-generation.
    fireEvent.click(dialogEl());
    expect(onClose).not.toHaveBeenCalled();
    expect(dialogEl().hasAttribute("open")).toBe(true);

    resolve();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
