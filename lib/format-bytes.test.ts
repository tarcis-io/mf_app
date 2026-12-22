import { describe, expect, it } from "vitest";

import { formatBytes } from "./format-bytes";

describe("formatBytes", () => {
  it("shows raw bytes below 1 KiB", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1023)).toBe("1023 B");
  });

  it("scales into KiB/MiB/GiB/TiB at the 1024 boundary", () => {
    expect(formatBytes(1024)).toBe("1 KiB");
    expect(formatBytes(20480)).toBe("20 KiB");
    expect(formatBytes(1024 ** 2)).toBe("1 MiB");
    expect(formatBytes(1024 ** 3)).toBe("1 GiB");
    expect(formatBytes(1024 ** 4)).toBe("1 TiB");
  });

  it("caps at TiB (the largest unit) rather than inventing a bigger one", () => {
    expect(formatBytes(1024 ** 5)).toBe("1024 TiB");
  });

  it("uses one decimal below 10 and whole numbers at/above 10", () => {
    // The rounding boundary the card relies on for a tidy, aligned column.
    expect(formatBytes(1.4 * 1024 ** 2)).toBe("1.4 MiB");
    expect(formatBytes(20.6 * 1024 ** 2)).toBe("21 MiB");
    // Exactly 10 crosses into whole-number formatting.
    expect(formatBytes(10 * 1024 ** 2)).toBe("10 MiB");
  });

  it("renders an em dash for a non-finite or negative size", () => {
    expect(formatBytes(-1)).toBe("—");
    expect(formatBytes(NaN)).toBe("—");
    expect(formatBytes(Infinity)).toBe("—");
  });
});
