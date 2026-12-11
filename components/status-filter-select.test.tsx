import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import StatusFilterSelect, {
  STATUS_FILTER_ALL,
  type StatusFilterValue,
} from "./status-filter-select";
import { STATUS_COLORS } from "./batch-status";
import { styleReferencesColor } from "@/test/colors";

/**
 * Controlled harness mirroring the real caller: owns the value and re-renders on
 * change, with `onChange` exposed as a spy. A <label> span provides the id the
 * listbox points at via `aria-labelledby`.
 */
function Harness({
  initial = STATUS_FILTER_ALL,
  onChangeSpy,
}: {
  initial?: StatusFilterValue;
  onChangeSpy?: (v: StatusFilterValue) => void;
}) {
  const [value, setValue] = useState<StatusFilterValue>(initial);
  return (
    <>
      <span id="lbl">Filter by status</span>
      <StatusFilterSelect
        value={value}
        onChange={(v) => {
          onChangeSpy?.(v);
          setValue(v);
        }}
        labelId="lbl"
      />
    </>
  );
}

const trigger = () =>
  screen.getByRole("button", { name: /Filter by status/ });
const open = () => fireEvent.click(trigger());

afterEach(() => {
  vi.clearAllMocks();
});

describe("StatusFilterSelect", () => {
  it("shows the selected label on the trigger and is collapsed initially", () => {
    render(<Harness initial="processed" />);

    expect(trigger()).toHaveTextContent("Processed");
    expect(trigger()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("opens a listbox with All statuses + the five statuses", () => {
    render(<Harness />);
    open();

    expect(trigger()).toHaveAttribute("aria-expanded", "true");
    const options = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "All statuses",
      "Creating",
      "Created",
      "Processing",
      "Processed",
      "Error",
    ]);
  });

  it("marks the current value as the selected option", () => {
    render(<Harness initial="error" />);
    open();

    expect(screen.getByRole("option", { name: "Error" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: "Created" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
  });

  it("selects an option on click, updates the trigger, and closes", () => {
    const onChange = vi.fn();
    render(<Harness onChangeSpy={onChange} />);
    open();

    fireEvent.click(screen.getByRole("option", { name: "Processing" }));

    expect(onChange).toHaveBeenCalledWith("processing");
    expect(trigger()).toHaveTextContent("Processing");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("renders each status option's color dot from STATUS_COLORS", () => {
    render(<Harness />);
    open();

    const errorOption = screen.getByRole("option", { name: "Error" });
    const dot = errorOption.querySelector("span[style]");
    const style = dot?.getAttribute("style") ?? "";
    expect(styleReferencesColor(style, STATUS_COLORS.error)).toBe(true);
  });

  it("supports keyboard: ArrowDown then Enter selects the next option", () => {
    const onChange = vi.fn();
    render(<Harness onChangeSpy={onChange} />);
    open(); // opens with "All statuses" (index 0) active

    const listbox = screen.getByRole("listbox");
    fireEvent.keyDown(listbox, { key: "ArrowDown" }); // → "Creating"
    fireEvent.keyDown(listbox, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("creating");
    expect(trigger()).toHaveTextContent("Creating");
  });

  it("supports keyboard: ArrowUp moves the active option up before committing", () => {
    const onChange = vi.fn();
    render(<Harness onChangeSpy={onChange} />);
    open(); // opens with "All statuses" (index 0) active

    const listbox = screen.getByRole("listbox");
    fireEvent.keyDown(listbox, { key: "ArrowDown" }); // → "Creating" (1)
    fireEvent.keyDown(listbox, { key: "ArrowDown" }); // → "Created" (2)
    fireEvent.keyDown(listbox, { key: "ArrowUp" }); // back up → "Creating" (1)
    fireEvent.keyDown(listbox, { key: "Enter" });

    expect(onChange).toHaveBeenCalledWith("creating");
    expect(trigger()).toHaveTextContent("Creating");
  });

  it("clamps at the top: ArrowUp from the first option stays on it", () => {
    const onChange = vi.fn();
    render(<Harness onChangeSpy={onChange} />);
    open(); // opens with "All statuses" (index 0) active

    const listbox = screen.getByRole("listbox");
    // activedescendant exposes which option is active without committing.
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "All statuses" }).id,
    );
    fireEvent.keyDown(listbox, { key: "ArrowUp" }); // already at the top → no wrap
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "All statuses" }).id,
    );

    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(STATUS_FILTER_ALL);
  });

  it("supports keyboard: Home jumps to the first option, End to the last", () => {
    const onChange = vi.fn();
    render(<Harness initial="processing" onChangeSpy={onChange} />);
    open(); // opens with "Processing" (index 3) active

    const listbox = screen.getByRole("listbox");
    fireEvent.keyDown(listbox, { key: "End" }); // → last option "Error" (5)
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "Error" }).id,
    );
    fireEvent.keyDown(listbox, { key: "Home" }); // → first option "All statuses" (0)
    expect(listbox.getAttribute("aria-activedescendant")).toBe(
      screen.getByRole("option", { name: "All statuses" }).id,
    );

    fireEvent.keyDown(listbox, { key: "Enter" }); // commits the Home target
    expect(onChange).toHaveBeenCalledWith(STATUS_FILTER_ALL);
    expect(trigger()).toHaveTextContent("All statuses");
  });

  it("supports keyboard: Space selects the active option (like Enter)", () => {
    const onChange = vi.fn();
    render(<Harness onChangeSpy={onChange} />);
    open(); // opens with "All statuses" (index 0) active

    const listbox = screen.getByRole("listbox");
    fireEvent.keyDown(listbox, { key: "ArrowDown" }); // → "Creating"
    fireEvent.keyDown(listbox, { key: " " }); // Space commits

    expect(onChange).toHaveBeenCalledWith("creating");
    expect(trigger()).toHaveTextContent("Creating");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("closes on Tab without committing a changed selection", () => {
    const onChange = vi.fn();
    render(<Harness initial="processed" onChangeSpy={onChange} />);
    open(); // opens with "Processed" (index 4) active

    const listbox = screen.getByRole("listbox");
    fireEvent.keyDown(listbox, { key: "ArrowUp" }); // highlight "Processing" (3) but don't commit
    fireEvent.keyDown(listbox, { key: "Tab" });

    // Leaving via Tab commits nothing: no onChange, value stays "Processed".
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger()).toHaveTextContent("Processed");
  });

  it("opens from the collapsed trigger via Enter / Space / ArrowDown", () => {
    render(<Harness />);

    // Each key is handled by the button's own onKeyDown → openList().
    for (const key of ["Enter", " ", "ArrowDown"]) {
      fireEvent.keyDown(trigger(), { key });
      expect(trigger()).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      // Reset to collapsed for the next key (Escape closes and refocuses trigger).
      fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });
      expect(screen.queryByRole("listbox")).toBeNull();
    }
  });

  it("closes on Escape and returns focus to the trigger", () => {
    render(<Harness />);
    open();

    fireEvent.keyDown(screen.getByRole("listbox"), { key: "Escape" });

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("closes when clicking outside the control", () => {
    render(
      <>
        <Harness />
        <button type="button">outside</button>
      </>,
    );
    open();
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));

    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keeps DOM focus on the listbox itself (roving activedescendant), not on an option", () => {
    // The widget uses a single focus model: focus stays on the <ul> (which owns
    // aria-activedescendant) and options are only "virtually" active — none takes
    // real focus. Guards against regressing to the mixed model (focusing <li>s
    // AND setting activedescendant), which reads inconsistently to screen readers.
    render(<Harness />);
    open();

    const listbox = screen.getByRole("listbox");
    expect(listbox).toHaveFocus();

    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    // Navigation moves activedescendant but not DOM focus.
    expect(listbox).toHaveFocus();
    expect(document.activeElement).not.toHaveAttribute("role", "option");
  });

  it("exposes listbox semantics (haspopup + activedescendant)", () => {
    render(<Harness />);
    expect(trigger()).toHaveAttribute("aria-haspopup", "listbox");

    open();
    const listbox = screen.getByRole("listbox");
    // activedescendant points at an option element that exists in the list.
    const active = listbox.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    expect(document.getElementById(active!)).not.toBeNull();
  });
});
