/**
 * Theme preference: the light/dark/system choice from the Settings page, applied
 * app-wide via a `data-theme` attribute on `<html>` and persisted in
 * `localStorage`. `globals.css` defines the palettes (light `:root`, dark under
 * `prefers-color-scheme` for "System", explicit `[data-theme]` overrides); the
 * init script below applies a stored choice before first paint; the Settings
 * radio reads/writes through the helpers here.
 */

/** Prefix for every persisted client config key. */
export const CONFIG_PREFIX = "massflowai-";

/** `localStorage` key for the saved theme (namespaced with {@link CONFIG_PREFIX}). */
export const THEME_STORAGE_KEY = `${CONFIG_PREFIX}theme`;

/**
 * The Settings radio options: `"system"` (follow the OS; the default, stored as
 * nothing) or an explicit `"light"`/`"dark"` (saved).
 */
export type ThemeChoice = "system" | "light" | "dark";

export type ResolvedTheme = "light" | "dark";

/** The explicit (non-system) choices — those that get persisted. */
const EXPLICIT_THEMES: readonly ResolvedTheme[] = ["light", "dark"];

/** Narrow an arbitrary string to an explicit theme (`"light"`/`"dark"`). */
function isExplicitTheme(value: string | null): value is ResolvedTheme {
  return value !== null && (EXPLICIT_THEMES as readonly string[]).includes(value);
}

/**
 * Inline `<head>` script (see `app/layout.tsx`) that applies a stored explicit
 * choice before first paint so there's no flash; "System" leaves the attribute
 * off and lets `prefers-color-scheme` decide. Tiny and dependency-free (runs
 * before the bundle) and try/catch-wrapped since `localStorage` can throw. Runs
 * inline, allowed by the CSP's `script-src 'unsafe-inline'` (no nonce needed).
 */
export const THEME_INIT_SCRIPT = `
(function () {
  try {
    var t = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    if (t === "light" || t === "dark") {
      document.documentElement.setAttribute("data-theme", t);
    } else {
      document.documentElement.removeAttribute("data-theme");
    }
  } catch (e) {}
})();
`.trim();

/**
 * Read the persisted choice — an explicit `"light"`/`"dark"`, else `"system"`
 * (absence = System). Returns `"system"` on the server and if storage throws.
 */
export function readThemeChoice(): ThemeChoice {
  if (typeof window === "undefined") return "system";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isExplicitTheme(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

/**
 * Apply a choice: update `<html data-theme>` and persist — explicit choices are
 * saved; `"system"` removes the key (default = absence) so the media query
 * governs again. Storage errors are swallowed (the attribute still updates).
 */
export function applyThemeChoice(choice: ThemeChoice): void {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (choice === "system") {
      root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", choice);
    }
  }

  if (typeof window !== "undefined") {
    try {
      if (choice === "system") {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, choice);
      }
    } catch {
      // Persisting is best-effort; the attribute above already reflects the
      // choice for this session.
    }
  }

  // A same-tab localStorage write fires no `storage` event, so notify in-page
  // subscribers (the Settings radio's useSyncExternalStore) ourselves.
  notifyThemeSubscribers();
}

// --- Subscription for `useSyncExternalStore` in the Settings radio ---

const subscribers = new Set<() => void>();

function notifyThemeSubscribers(): void {
  for (const callback of subscribers) callback();
}

/**
 * Subscribe to theme-choice changes — fires on this tab's {@link
 * applyThemeChoice} writes and on other tabs' `localStorage` changes. Returns an
 * unsubscribe fn; no-op on the server. Pairs with {@link readThemeChoice} as the
 * `useSyncExternalStore` snapshot.
 */
export function subscribeThemeChoice(callback: () => void): () => void {
  subscribers.add(callback);

  const onStorage = (event: StorageEvent) => {
    // Only our key (or a full clear, where `key` is null) is relevant.
    if (event.key === THEME_STORAGE_KEY || event.key === null) callback();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }

  return () => {
    subscribers.delete(callback);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}
