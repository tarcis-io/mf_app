"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import { STATUS_COLORS, STATUS_LABELS } from "@/components/batches/status-badge";
import { BATCH_STATUSES, type BatchStatus } from "@/lib/mf-service";

/** Sentinel for the "all statuses" choice (no single color). */
export const STATUS_FILTER_ALL = "all";

/** The value a status filter can hold: a concrete status or "all". */
export type StatusFilterValue = BatchStatus | typeof STATUS_FILTER_ALL;

interface Option {
  value: StatusFilterValue;
  label: string;
  /** Dot color, or null for "All statuses". */
  color: string | null;
}

/** All + the five statuses, in lifecycle order (matches the home page). */
const OPTIONS: Option[] = [
  { value: STATUS_FILTER_ALL, label: "All statuses", color: null },
  ...BATCH_STATUSES.map((s) => ({
    value: s,
    label: STATUS_LABELS[s],
    color: STATUS_COLORS[s],
  })),
];

/** A color dot (or an invisible placeholder for "All", so labels stay aligned). */
function Dot({ color }: { color: string | null }) {
  return (
    <span
      aria-hidden="true"
      className="h-2 w-2 shrink-0 rounded-full"
      style={color ? { backgroundColor: color } : { visibility: "hidden" }}
    />
  );
}

interface StatusFilterSelectProps {
  value: StatusFilterValue;
  onChange: (value: StatusFilterValue) => void;
  /** Id of the external `<label>` describing this control (for `aria-labelledby`). */
  labelId: string;
}

/**
 * Accessible status picker that shows a color dot + label on every option —
 * which a native `<select>` can't do in its open list. Implemented as an ARIA
 * listbox (button + popup); reusable wherever a status filter is needed.
 */
export default function StatusFilterSelect({
  value,
  onChange,
  labelId,
}: StatusFilterSelectProps) {
  const [open, setOpen] = useState(false);
  // The highlighted (not yet chosen) option while navigating by keyboard.
  const [activeIndex, setActiveIndex] = useState(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const baseId = useId();
  const optionId = (i: number) => `${baseId}-opt-${i}`;

  const selectedIndex = OPTIONS.findIndex((o) => o.value === value);
  const selected = OPTIONS[selectedIndex] ?? OPTIONS[0]!;

  const close = useCallback((focusButton = true) => {
    setOpen(false);
    if (focusButton) buttonRef.current?.focus();
  }, []);

  // Open with the current selection highlighted.
  const openList = useCallback(() => {
    setActiveIndex(selectedIndex < 0 ? 0 : selectedIndex);
    setOpen(true);
  }, [selectedIndex]);

  const commit = useCallback(
    (i: number) => {
      const opt = OPTIONS[i];
      if (opt) onChange(opt.value);
      close();
    },
    [onChange, close],
  );

  // Roving `aria-activedescendant`: focus stays on the listbox itself (which
  // owns `aria-activedescendant`); options are "virtually" active and never take
  // real DOM focus. Move focus onto the list when it opens so keys reach it.
  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  // Keep the active option scrolled into view as the user navigates, without
  // focusing it. `scrollIntoView` isn't implemented in jsdom, so it's optional-
  // chained to stay a no-op under test.
  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex]);

  // Close on a click outside the whole control.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onButtonKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openList();
    }
  };

  const onListKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, OPTIONS.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        break;
      case "Home":
        e.preventDefault();
        setActiveIndex(0);
        break;
      case "End":
        e.preventDefault();
        setActiveIndex(OPTIONS.length - 1);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        commit(activeIndex);
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        // Leaving the control commits nothing; just close (keep focus flow natural).
        close(false);
        break;
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${baseId}-value`}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onButtonKeyDown}
        className="flex h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-foreground/15 bg-background pl-3 pr-9 text-left text-sm text-foreground outline-none transition-colors hover:border-foreground/25 focus-visible:border-foreground/25 focus-visible:ring-2 focus-visible:ring-primary"
      >
        <Dot color={selected.color} />
        <span id={`${baseId}-value`} className="truncate">
          {selected.label}
        </span>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/50"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open ? (
        <ul
          ref={listRef}
          // Focused programmatically on open (roving activedescendant), so it
          // needs to be focusable but not a Tab stop.
          tabIndex={-1}
          role="listbox"
          aria-labelledby={labelId}
          aria-activedescendant={optionId(activeIndex)}
          onKeyDown={onListKeyDown}
          className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-foreground/15 bg-background py-1 shadow-xl outline-none"
        >
          {OPTIONS.map((opt, i) => {
            const isSelected = opt.value === value;
            const isActive = i === activeIndex;
            return (
              <li
                key={opt.value}
                id={optionId(i)}
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                data-active={isActive}
                onClick={() => commit(i)}
                onMouseEnter={() => setActiveIndex(i)}
                className={`flex cursor-pointer items-center gap-2 px-3 py-2 text-sm outline-none ${
                  isActive ? "bg-foreground/[.06]" : ""
                } ${isSelected ? "font-medium text-foreground" : "text-foreground/80"}`}
              >
                <Dot color={opt.color} />
                <span className="truncate">{opt.label}</span>
                {isSelected ? (
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="ml-auto h-4 w-4 text-primary"
                  >
                    <path d="m5 12 5 5L20 7" />
                  </svg>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
