import { afterEach, describe, expect, it, vi } from "vitest";

import { generateReport } from "./generate-report-action";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("generateReport", () => {
  it("logs the chosen configuration (placeholder until the real export lands)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const config = {
      batchId: "batch-1",
      sections: [
        { section: "annotations", filtered: true, columns: ["Compound", "Score"] },
      ],
    };

    await expect(generateReport(config)).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("Generate report", config);
  });
});
