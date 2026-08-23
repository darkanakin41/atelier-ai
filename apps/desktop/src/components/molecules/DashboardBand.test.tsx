import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DashboardBand } from "./DashboardBand";

describe("DashboardBand", () => {
  it("renders the title heading and its children", () => {
    render(
      <DashboardBand title="Needs you">
        <div>Row content</div>
      </DashboardBand>,
    );
    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(screen.getByText("Row content")).toBeInTheDocument();
  });
});
