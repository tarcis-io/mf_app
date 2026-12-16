import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import InfoRow from "./info-row";

describe("InfoRow", () => {
  it("renders the label as a <dt> and the value as its <dd>", () => {
    render(
      <dl>
        <InfoRow label="Version">
          <span>v1.2.3</span>
        </InfoRow>
      </dl>,
    );

    const dt = screen.getByText("Version");
    expect(dt.tagName).toBe("DT");

    // The value sits in the <dd> paired with that <dt>.
    const dd = dt.nextElementSibling;
    expect(dd?.tagName).toBe("DD");
    expect(dd).toHaveTextContent("v1.2.3");
  });
});
