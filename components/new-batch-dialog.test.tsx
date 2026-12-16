import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BATCH_FILE_FIELDS, MAX_BATCH_NAME_LENGTH, MAX_BATCH_UPLOAD_BYTES } from "@/lib/mf-service";

// The form phase hands off to BatchCreateProgress, which runs the actual
// create/upload/complete flow. Mock it so this suite stays focused on the
// dialog's own behavior — open/close, form validation, and the handoff — and
// records the props it was handed. The progress component is covered in its own
// test (batch-create-progress.test.tsx).
const { progressSpy } = vi.hoisted(() => ({ progressSpy: vi.fn() }));
vi.mock("@/components/batch-create-progress", () => ({
  default: (props: { name: string; files: Record<string, File> }) => {
    progressSpy(props);
    return <div data-testid="progress-phase">uploading {props.name}</div>;
  },
}));

import NewBatchDialog from "./new-batch-dialog";

/** User-facing labels of the file inputs (mirrors FILE_LABELS in the component). */
const FILE_LABELS: Record<string, string> = {
  mzmine_full_feature_table: "Full feature table",
  gnps_feature_table_reformated: "Feature table (reformatted)",
  gnps_merged_results: "Merged results",
  metadata: "Metadata",
  annotations: "Annotations",
};

/** A dummy file with the given name (extension drives client-side validation). */
function file(name: string) {
  return new File(["data"], name, { type: "text/plain" });
}

/** A file reporting an arbitrary `size` without allocating bytes (for the size guard). */
function fileOfSize(name: string, size: number) {
  const f = file(name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

/** Open the dialog by clicking the "+ New" trigger. */
function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: /new/i }));
}

/** The dialog element (the only <dialog> in the tree). */
function dialogEl(): HTMLDialogElement {
  return document.querySelector("dialog") as HTMLDialogElement;
}

/** Submit the form by firing its submit event (reliable in jsdom, unlike a button click). */
function submitForm() {
  fireEvent.submit(document.querySelector("form") as HTMLFormElement);
}

/**
 * The file input for a given slot key, located by its visible label. Uses a
 * `startsWith` function matcher rather than a RegExp built from the label: one
 * label is "Feature table (reformatted)", whose parentheses would be parsed as a
 * regex group (matching "Feature table reformatted", which isn't in the DOM) and
 * throw. The rendered label is "<label>(<accept>)", so a prefix match on the
 * plain label is unambiguous across the five.
 */
function fileInput(key: string): HTMLInputElement {
  const label = FILE_LABELS[key]!;
  return screen.getByLabelText((content) => content.startsWith(label), {
    selector: 'input[type="file"]',
  }) as HTMLInputElement;
}

/** Fill the Name field and choose a valid file for every required input. */
function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Spring run" },
  });
  for (const { key, accept } of BATCH_FILE_FIELDS) {
    fireEvent.change(fileInput(key), {
      target: { files: [file(`whatever${accept}`)] },
    });
  }
}

beforeEach(() => {
  progressSpy.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("NewBatchDialog", () => {
  it("renders a '+ New' trigger and the dialog is closed initially", () => {
    render(<NewBatchDialog />);

    expect(screen.getByRole("button", { name: /new/i })).toBeInTheDocument();
    expect(dialogEl().hasAttribute("open")).toBe(false);
  });

  it("opens the dialog when '+ New' is clicked", () => {
    render(<NewBatchDialog />);

    openDialog();

    expect(dialogEl().hasAttribute("open")).toBe(true);
    expect(
      screen.getByRole("heading", { name: "New batch" }),
    ).toBeInTheDocument();
  });

  it("focuses the Name field on open", () => {
    render(<NewBatchDialog />);

    openDialog();

    expect(screen.getByLabelText("Name")).toHaveFocus();
  });

  it("caps the Name field length client-side (matches the Server Action bound)", () => {
    render(<NewBatchDialog />);

    openDialog();

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "maxLength",
      String(MAX_BATCH_NAME_LENGTH),
    );
  });

  it("groups the files into MZmine (1), GNPS (2), and Custom (2) cards", () => {
    render(<NewBatchDialog />);
    openDialog();

    const mzmine = screen.getByRole("group", { name: "MZmine files" });
    const gnps = screen.getByRole("group", { name: "GNPS files" });
    const custom = screen.getByRole("group", { name: "Custom files" });
    expect(mzmine.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(gnps.querySelectorAll('input[type="file"]')).toHaveLength(2);
    expect(custom.querySelectorAll('input[type="file"]')).toHaveLength(2);
  });

  it("renders the Name field plus all five labelled file inputs", () => {
    render(<NewBatchDialog />);
    openDialog();

    expect(screen.getByLabelText("Name")).toBeInTheDocument();
    for (const { key } of BATCH_FILE_FIELDS) {
      expect(fileInput(key), `input ${key}`).toBeInTheDocument();
    }
  });

  describe("closing", () => {
    it("closes when Cancel is clicked", () => {
      render(<NewBatchDialog />);
      openDialog();

      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(dialogEl().hasAttribute("open")).toBe(false);
    });

    it("closes on a backdrop click (a click whose target is the dialog itself)", () => {
      render(<NewBatchDialog />);
      openDialog();

      fireEvent.click(dialogEl());

      expect(dialogEl().hasAttribute("open")).toBe(false);
    });

    it("does NOT close when the dialog's inner content is clicked", () => {
      render(<NewBatchDialog />);
      openDialog();

      fireEvent.click(screen.getByRole("heading", { name: "New batch" }));

      expect(dialogEl().hasAttribute("open")).toBe(true);
    });
  });

  describe("validation", () => {
    it("disables 'Create batch' until the name and all files are valid", () => {
      render(<NewBatchDialog />);
      openDialog();

      const submit = screen.getByRole("button", { name: /create batch/i });
      // It must stay a real form-submit button (the tests drive submission via
      // the form's submit event), so a regression to type="button" is caught.
      expect(submit).toHaveAttribute("type", "submit");
      expect(submit).toBeDisabled();

      fillValidForm();
      expect(submit).toBeEnabled();
    });

    it("blocks submit and warns when the files total more than the cap", () => {
      render(<NewBatchDialog />);
      openDialog();

      fireEvent.change(screen.getByLabelText("Name"), {
        target: { value: "Spring run" },
      });
      BATCH_FILE_FIELDS.forEach(({ key, accept }, i) => {
        const size = i === 0 ? MAX_BATCH_UPLOAD_BYTES + 1 : 10;
        fireEvent.change(fileInput(key), {
          target: { files: [fileOfSize(`whatever${accept}`, size)] },
        });
      });

      expect(screen.getByText(/total more than/i)).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /create batch/i }),
      ).toBeDisabled();
    });

    it("allows submit when the files total is within the cap", () => {
      render(<NewBatchDialog />);
      openDialog();

      fireEvent.change(screen.getByLabelText("Name"), {
        target: { value: "Spring run" },
      });
      BATCH_FILE_FIELDS.forEach(({ key, accept }) => {
        fireEvent.change(fileInput(key), {
          target: { files: [fileOfSize(`whatever${accept}`, 1024)] },
        });
      });

      expect(screen.queryByText(/total more than/i)).toBeNull();
      expect(
        screen.getByRole("button", { name: /create batch/i }),
      ).toBeEnabled();
    });

    it("keeps submit disabled if the name is blank", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();
      fireEvent.change(screen.getByLabelText("Name"), { target: { value: "" } });

      expect(screen.getByRole("button", { name: /create batch/i })).toBeDisabled();
    });

    it("rejects a wrong extension and shows a per-field warning", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();

      // Replace the GNPS merged-results (.tsv) file with a .csv — wrong type.
      fireEvent.change(fileInput("gnps_merged_results"), {
        target: { files: [file("results.csv")] },
      });

      expect(screen.getByText(/expected a \.tsv file/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /create batch/i })).toBeDisabled();
    });

    it("accepts the correct extensions (.csv for mzmine, .tsv for gnps merged)", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();

      expect(screen.queryByText(/expected a/i)).toBeNull();
      expect(screen.getByRole("button", { name: /create batch/i })).toBeEnabled();
    });

    it("clears the warning and re-enables submit when a bad file is corrected", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();

      const input = fileInput("gnps_merged_results");
      fireEvent.change(input, { target: { files: [file("results.csv")] } });
      expect(screen.getByText(/expected a \.tsv file/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /create batch/i })).toBeDisabled();

      fireEvent.change(input, { target: { files: [file("results.tsv")] } });
      expect(screen.queryByText(/expected a \.tsv file/i)).toBeNull();
      expect(screen.getByRole("button", { name: /create batch/i })).toBeEnabled();
    });
  });

  describe("handoff to the upload phase", () => {
    it("swaps the form for the progress phase on submit, passing the name and files", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();

      submitForm();

      // The form is replaced by the progress phase (same dialog, no close).
      expect(screen.getByTestId("progress-phase")).toBeInTheDocument();
      expect(document.querySelector("form")).toBeNull();
      expect(dialogEl().hasAttribute("open")).toBe(true);

      // It receives the trimmed name and a complete BatchFiles map.
      expect(progressSpy).toHaveBeenCalledOnce();
      const props = progressSpy.mock.calls[0]![0] as {
        name: string;
        files: Record<string, File>;
      };
      expect(props.name).toBe("Spring run");
      for (const { key } of BATCH_FILE_FIELDS) {
        expect(props.files[key], `file ${key}`).toBeInstanceOf(File);
      }
    });

    it("trims the name before handing it to the upload phase", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();
      fireEvent.change(screen.getByLabelText("Name"), {
        target: { value: "  Spring run  " },
      });

      submitForm();

      expect(progressSpy.mock.calls[0]![0].name).toBe("Spring run");
    });

    it("does not hand off while the form is invalid", () => {
      render(<NewBatchDialog />);
      openDialog();
      // Only a name, no files.
      fireEvent.change(screen.getByLabelText("Name"), {
        target: { value: "Spring run" },
      });

      submitForm();

      expect(progressSpy).not.toHaveBeenCalled();
      expect(document.querySelector("form")).not.toBeNull();
    });

    it("pins the dialog open during the upload phase (backdrop click is ignored)", () => {
      render(<NewBatchDialog />);
      openDialog();
      fillValidForm();
      submitForm();

      // Now in the progress phase. A backdrop click must NOT close it — an
      // in-flight upload can't be torn down by a stray click.
      expect(screen.getByTestId("progress-phase")).toBeInTheDocument();
      fireEvent.click(dialogEl());

      expect(dialogEl().hasAttribute("open")).toBe(true);
      expect(screen.getByTestId("progress-phase")).toBeInTheDocument();
    });
  });

  it("stays dismissable on the form phase (backdrop click closes)", () => {
    render(<NewBatchDialog />);
    openDialog();

    // Before any submit, a backdrop click closes as usual.
    fireEvent.click(dialogEl());

    expect(dialogEl().hasAttribute("open")).toBe(false);
  });

  it("resets to a blank form after closing and reopening", () => {
    render(<NewBatchDialog />);
    openDialog();
    fillValidForm();
    expect(screen.getByLabelText("Name")).toHaveValue("Spring run");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    openDialog();

    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByRole("button", { name: /create batch/i })).toBeDisabled();
  });
});
