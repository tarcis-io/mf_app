import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  DangerButton,
  DialogFooter,
  ErrorBanner,
  PrimaryButton,
  SecondaryButton,
} from "./dialog-parts";

/**
 * Shared presentational parts for the batch dialogs (new / edit / delete). The
 * dialogs' own tests lean on the contracts guarded here — button `type` (a
 * regression to the wrong type would break form submission or accidentally
 * submit), the disabled-while-pending behavior, and the error banner's
 * `role="alert"` + optional `id` (used for `aria-describedby`) — so pinning them
 * at the source keeps those tests honest.
 */
describe("dialog-parts", () => {
  describe("SecondaryButton", () => {
    it("is a non-submit button that fires onClick and can be disabled", () => {
      const onClick = vi.fn();
      const { rerender } = render(
        <SecondaryButton onClick={onClick}>Cancel</SecondaryButton>,
      );

      const button = screen.getByRole("button", { name: "Cancel" });
      // type="button": it must never submit the enclosing form.
      expect(button).toHaveAttribute("type", "button");
      expect(button).toBeEnabled();
      button.click();
      expect(onClick).toHaveBeenCalledOnce();

      rerender(
        <SecondaryButton onClick={onClick} disabled>
          Cancel
        </SecondaryButton>,
      );
      expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    });
  });

  describe("PrimaryButton", () => {
    it("defaults to type=submit (the new/edit forms submit through it)", () => {
      render(<PrimaryButton>Create batch</PrimaryButton>);

      expect(screen.getByRole("button", { name: "Create batch" })).toHaveAttribute(
        "type",
        "submit",
      );
    });

    it("can opt into type=button with an onClick, and can be disabled", () => {
      const onClick = vi.fn();
      const { rerender } = render(
        <PrimaryButton type="button" onClick={onClick}>
          Go
        </PrimaryButton>,
      );

      const button = screen.getByRole("button", { name: "Go" });
      expect(button).toHaveAttribute("type", "button");
      button.click();
      expect(onClick).toHaveBeenCalledOnce();

      rerender(
        <PrimaryButton disabled>Go</PrimaryButton>,
      );
      expect(screen.getByRole("button", { name: "Go" })).toBeDisabled();
    });

    it("shows a spinner and sets aria-busy while busy (like 'Download all')", () => {
      const { rerender } = render(<PrimaryButton>Edit batch</PrimaryButton>);
      const idle = screen.getByRole("button", { name: "Edit batch" });
      expect(idle).toHaveAttribute("aria-busy", "false");
      expect(idle.querySelector("svg")).toBeNull();

      rerender(<PrimaryButton busy>Saving…</PrimaryButton>);
      const busy = screen.getByRole("button", { name: "Saving…" });
      expect(busy).toHaveAttribute("aria-busy", "true");
      // The spinner is decorative, so the accessible name stays the label.
      expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
    });
  });

  describe("DangerButton", () => {
    it("is a non-submit button that fires onClick and can be disabled", () => {
      const onClick = vi.fn();
      const { rerender } = render(
        <DangerButton onClick={onClick}>Delete batch</DangerButton>,
      );

      const button = screen.getByRole("button", { name: "Delete batch" });
      expect(button).toHaveAttribute("type", "button");
      button.click();
      expect(onClick).toHaveBeenCalledOnce();

      rerender(
        <DangerButton onClick={onClick} disabled>
          Delete batch
        </DangerButton>,
      );
      expect(screen.getByRole("button", { name: "Delete batch" })).toBeDisabled();
    });

    it("shows a spinner and sets aria-busy while busy (like 'Download all')", () => {
      const { rerender } = render(
        <DangerButton onClick={vi.fn()}>Delete batch</DangerButton>,
      );
      const idle = screen.getByRole("button", { name: "Delete batch" });
      expect(idle).toHaveAttribute("aria-busy", "false");
      expect(idle.querySelector("svg")).toBeNull();

      rerender(
        <DangerButton onClick={vi.fn()} busy>
          Deleting…
        </DangerButton>,
      );
      const busy = screen.getByRole("button", { name: "Deleting…" });
      expect(busy).toHaveAttribute("aria-busy", "true");
      expect(busy.querySelector("svg.animate-spin")).not.toBeNull();
    });
  });

  describe("ErrorBanner", () => {
    it("announces its message via role=alert", () => {
      render(<ErrorBanner>Something went wrong</ErrorBanner>);

      expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    });

    it("exposes an optional id for aria-describedby association", () => {
      render(<ErrorBanner id="err-1">Nope</ErrorBanner>);

      expect(screen.getByRole("alert")).toHaveAttribute("id", "err-1");
    });

    it("has no id attribute when none is given", () => {
      render(<ErrorBanner>Nope</ErrorBanner>);

      expect(screen.getByRole("alert")).not.toHaveAttribute("id");
    });
  });

  describe("DialogFooter", () => {
    it("renders its action children", () => {
      render(
        <DialogFooter>
          <button type="button">Cancel</button>
          <button type="submit">Save</button>
        </DialogFooter>,
      );

      expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });
  });
});
