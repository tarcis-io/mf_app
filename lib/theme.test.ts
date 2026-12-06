import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyThemeChoice,
  CONFIG_PREFIX,
  readThemeChoice,
  subscribeThemeChoice,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
} from "./theme";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

describe("config key naming", () => {
  it("uses the massflowai- prefix for the theme key", () => {
    expect(THEME_STORAGE_KEY).toBe("massflowai-theme");
    expect(THEME_STORAGE_KEY.startsWith(CONFIG_PREFIX)).toBe(true);
    expect(CONFIG_PREFIX).toBe("massflowai-");
  });
});

describe("readThemeChoice", () => {
  it("defaults to 'system' when nothing is stored", () => {
    expect(readThemeChoice()).toBe("system");
  });

  it("returns the stored explicit choice", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    expect(readThemeChoice()).toBe("dark");

    localStorage.setItem(THEME_STORAGE_KEY, "light");
    expect(readThemeChoice()).toBe("light");
  });

  it("falls back to 'system' for an unrecognized stored value", () => {
    // A stray/old value must never select a bogus theme.
    localStorage.setItem(THEME_STORAGE_KEY, "solarized");
    expect(readThemeChoice()).toBe("system");
  });

  it("falls back to 'system' when localStorage.getItem throws (private mode)", () => {
    // Safari private mode and locked-down storage can make getItem throw; the
    // read must degrade to the default rather than propagate the error.
    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new DOMException("denied", "SecurityError");
      });

    expect(readThemeChoice()).toBe("system");

    getItem.mockRestore();
  });

  it("returns 'system' on the server (no window)", () => {
    // In SSR there's no `window`; the helper must short-circuit to the default
    // without touching storage. Delete the global for the duration of the call
    // (jsdom defines it), then restore it.
    const originalWindow = globalThis.window;
    // @ts-expect-error — intentionally simulating a server environment.
    delete globalThis.window;

    try {
      expect(readThemeChoice()).toBe("system");
    } finally {
      globalThis.window = originalWindow;
    }
  });
});

describe("applyThemeChoice", () => {
  it("sets data-theme and persists an explicit choice", () => {
    applyThemeChoice("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    applyThemeChoice("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("clears storage and the attribute when choosing System", () => {
    // Start from an explicit choice...
    applyThemeChoice("dark");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    // ...then go back to System: the key must be REMOVED (not set to
    // "system"), and the attribute dropped so the media query governs again.
    applyThemeChoice("system");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });

  it("round-trips through readThemeChoice", () => {
    applyThemeChoice("light");
    expect(readThemeChoice()).toBe("light");

    applyThemeChoice("system");
    expect(readThemeChoice()).toBe("system");
  });

  it("still updates the attribute when persisting an explicit choice throws", () => {
    // Persisting is best-effort: if setItem throws (quota/private mode), the
    // attribute must still reflect the choice for the current session.
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("quota", "QuotaExceededError");
      });

    expect(() => applyThemeChoice("dark")).not.toThrow();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    setItem.mockRestore();
  });

  it("still clears the attribute when removing the key throws (System)", () => {
    // Same best-effort contract for the System → remove path.
    applyThemeChoice("dark");
    const removeItem = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new DOMException("denied", "SecurityError");
      });

    expect(() => applyThemeChoice("system")).not.toThrow();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);

    removeItem.mockRestore();
  });
});

describe("THEME_INIT_SCRIPT", () => {
  it("references the storage key and only sets the attribute for explicit themes", () => {
    // The inline script reads the namespaced key and applies light/dark.
    expect(THEME_INIT_SCRIPT).toContain(JSON.stringify(THEME_STORAGE_KEY));
    expect(THEME_INIT_SCRIPT).toContain("data-theme");
    expect(THEME_INIT_SCRIPT).toContain('"light"');
    expect(THEME_INIT_SCRIPT).toContain('"dark"');
    // Must be resilient to localStorage throwing (private mode, etc.).
    expect(THEME_INIT_SCRIPT).toContain("try");
    expect(THEME_INIT_SCRIPT).toContain("catch");
  });

  it("applies a stored theme when executed in the document", () => {
    // Prove the script actually does what the <head> injection relies on.
    // Indirect eval runs it in global scope, where `localStorage`/`document`
    // live (the script is an IIFE, not a module).
    const run = () => (0, eval)(THEME_INIT_SCRIPT);

    localStorage.setItem(THEME_STORAGE_KEY, "dark");
    run();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");

    // With no stored value (System) it removes the attribute.
    localStorage.removeItem(THEME_STORAGE_KEY);
    run();
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  });
});

describe("subscribeThemeChoice", () => {
  it("notifies subscribers when the choice changes, and stops after unsubscribe", () => {
    let calls = 0;
    const unsubscribe = subscribeThemeChoice(() => {
      calls += 1;
    });

    // A same-tab apply must push a notification (no native `storage` event
    // fires in the writing tab) — this is what drives the radio's re-read.
    applyThemeChoice("dark");
    expect(calls).toBe(1);

    applyThemeChoice("system");
    expect(calls).toBe(2);

    // After unsubscribing, further changes don't call back.
    unsubscribe();
    applyThemeChoice("light");
    expect(calls).toBe(2);
  });

  it("notifies on a cross-tab `storage` event for the theme key", () => {
    // Another tab's write fires a native `storage` event (unlike same-tab
    // writes). The subscriber must react so the radio re-reads the new choice.
    let calls = 0;
    const unsubscribe = subscribeThemeChoice(() => {
      calls += 1;
    });

    window.dispatchEvent(
      new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "dark" }),
    );
    expect(calls).toBe(1);

    unsubscribe();
    // After unsubscribing, the listener is detached — no more callbacks.
    window.dispatchEvent(
      new StorageEvent("storage", { key: THEME_STORAGE_KEY, newValue: "light" }),
    );
    expect(calls).toBe(1);
  });

  it("ignores a cross-tab `storage` event for an unrelated key", () => {
    // Only our namespaced key (or a full clear) is relevant; a write to some
    // other app key must not trigger a re-read.
    let calls = 0;
    const unsubscribe = subscribeThemeChoice(() => {
      calls += 1;
    });

    window.dispatchEvent(
      new StorageEvent("storage", { key: "some-other-key", newValue: "x" }),
    );
    expect(calls).toBe(0);

    unsubscribe();
  });

  it("notifies on a full storage clear (`storage` event with a null key)", () => {
    // `localStorage.clear()` in another tab dispatches a `storage` event whose
    // `key` is null; treat it as "our value may have changed" and re-read.
    let calls = 0;
    const unsubscribe = subscribeThemeChoice(() => {
      calls += 1;
    });

    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(calls).toBe(1);

    unsubscribe();
  });
});
