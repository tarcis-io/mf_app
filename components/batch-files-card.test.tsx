import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import BatchFilesCard from "./batch-files-card";
import { type BatchFile } from "@/lib/mf-service";

function makeFile(overrides: Partial<BatchFile> = {}): BatchFile {
  return {
    filename: "mzmine_annotations.csv",
    size: 20480,
    content_type: "text/csv",
    updated: "2026-01-15T09:30:05Z",
    ...overrides,
  };
}

describe("BatchFilesCard", () => {
  it("titles the card 'Files' with a decorative icon", () => {
    render(<BatchFilesCard batchId="b1" result={{ files: [makeFile()] }} />);

    const heading = screen.getByRole("heading", { name: "Files" });
    expect(heading.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("lists each file with a per-file download link to the proxy route", () => {
    render(
      <BatchFilesCard
        batchId="batch-1"
        result={{
          files: [
            makeFile({ filename: "mzmine_annotations.csv" }),
            makeFile({ filename: "gnps_merged_results.tsv" }),
          ],
        }}
      />,
    );

    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows).toHaveLength(2);

    const link = screen.getByRole("link", {
      name: "Download mzmine_annotations.csv",
    });
    expect(link).toHaveAttribute(
      "href",
      "/api/batches/batch-1/files/mzmine_annotations.csv",
    );
    expect(link).toHaveAttribute("download");
  });

  it("url-encodes the batch id and filename in download links", () => {
    render(
      <BatchFilesCard
        batchId="a/b"
        result={{ files: [makeFile({ filename: "weird name.csv" })] }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Download weird name.csv" }),
    ).toHaveAttribute("href", "/api/batches/a%2Fb/files/weird%20name.csv");
  });

  it("shows 'Download all' (archive link) only when there are files", () => {
    const { rerender } = render(
      <BatchFilesCard batchId="b1" result={{ files: [makeFile()] }} />,
    );

    const all = screen.getByRole("link", { name: /download all/i });
    expect(all).toHaveAttribute("href", "/api/batches/b1/files/archive");
    expect(all).toHaveAttribute("download");

    // No files → no "Download all".
    rerender(<BatchFilesCard batchId="b1" result={{ files: [] }} />);
    expect(screen.queryByRole("link", { name: /download all/i })).toBeNull();
  });

  it("shows a 'No files yet' empty state (e.g. still uploading)", () => {
    render(<BatchFilesCard batchId="b1" result={{ files: [] }} />);

    expect(screen.getByText(/no files yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows an error state when the files couldn't load", () => {
    render(<BatchFilesCard batchId="b1" result={{ error: true }} />);

    expect(screen.getByText(/couldn't load files/i)).toBeInTheDocument();
    // Title still renders; no rows, no download-all.
    expect(screen.getByRole("heading", { name: "Files" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download all/i })).toBeNull();
  });

  it("formats file sizes human-readably", () => {
    render(
      <BatchFilesCard
        batchId="b1"
        result={{
          files: [
            makeFile({ filename: "a", size: 512 }), // bytes
            makeFile({ filename: "b", size: 20480 }), // 20 KB
            makeFile({ filename: "c", size: 1_468_006 }), // ~1.4 MB
          ],
        }}
      />,
    );

    expect(screen.getByText("512 B")).toBeInTheDocument();
    expect(screen.getByText("20 KB")).toBeInTheDocument();
    expect(screen.getByText("1.4 MB")).toBeInTheDocument();
  });
});
