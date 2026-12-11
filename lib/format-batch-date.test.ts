import { describe, expect, it } from "vitest";

import { formatBatchDate } from "./format-batch-date";

describe("formatBatchDate", () => {
  it("formats an ISO timestamp as `D Mon YYYY`", () => {
    expect(formatBatchDate("2026-01-15T09:30:00Z")).toBe("15 Jan 2026");
  });

  it("formats deterministically in UTC regardless of the clock's time zone", () => {
    // Fixed locale + UTC is what keeps the server prerender and client hydration
    // identical (a locale/zone-dependent render would trip a hydration warning).
    // A late-UTC-evening instant must not roll into the next day.
    expect(formatBatchDate("2026-01-15T23:59:59Z")).toBe("15 Jan 2026");
    // ...nor back into the previous day for an early-morning instant.
    expect(formatBatchDate("2026-01-15T00:00:00Z")).toBe("15 Jan 2026");
  });

  it("echoes an unparseable value back instead of rendering 'Invalid Date'", () => {
    // The fallback the detail page and list rely on: a bad timestamp shows the
    // raw string, never the literal "Invalid Date".
    expect(formatBatchDate("not a date")).toBe("not a date");
  });

  it("echoes an empty string back", () => {
    expect(formatBatchDate("")).toBe("");
  });
});
