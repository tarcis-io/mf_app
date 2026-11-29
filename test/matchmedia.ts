import { vi } from "vitest";

/**
 * Shared `matchMedia` stub for the drawer tests. jsdom doesn't implement
 * `window.matchMedia`, but the drawer's drag-to-close gate asks
 * `matchMedia("(min-width: 1024px)")` whether it's a static desktop column
 * (drag disabled) or a slide-over (drag enabled). This installs a controllable
 * stub so a test can pick the viewport: `desktop: true` makes the
 * `min-width: 1024px` query report a match, `false` makes it a slide-over.
 *
 * Lives under `test/` (not `components/`) so it's neither collected as a test
 * nor counted toward coverage. Used by `app-shell.test.tsx` and
 * `app-shell.hooks.test.tsx`, which had identical copies of this.
 */
export function setViewport({ desktop }: { desktop: boolean }): void {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("min-width: 1024px") ? desktop : !desktop,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    })),
  );
}
