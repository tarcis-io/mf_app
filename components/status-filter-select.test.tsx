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
