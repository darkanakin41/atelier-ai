import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { TableHeadCell } from "./TableHeadCell";

function renderInTable(cell: React.ReactNode) {
  render(
    <table>
      <thead>
        <tr>{cell}</tr>
      </thead>
    </table>,
  );
}

describe("TableHeadCell", () => {
  it("renders a column header with the table header recipe", () => {
    renderInTable(<TableHeadCell>Agent</TableHeadCell>);
    const th = screen.getByRole("columnheader", { name: "Agent" });
    expect(th.getAttribute("scope")).toBe("col");
    expect(th.className).toContain("font-mono");
    expect(th.className).toContain("uppercase");
    expect(th.className).toContain("text-left");
  });

  it("merges extra className without dropping the base recipe", () => {
    renderInTable(<TableHeadCell className="w-48">Agent</TableHeadCell>);
    const th = screen.getByRole("columnheader", { name: "Agent" });
    expect(th.className).toContain("w-48");
    expect(th.className).toContain("px-4");
  });
});
