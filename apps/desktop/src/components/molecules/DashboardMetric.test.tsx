import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Bell } from "lucide-react";
import { DashboardMetric } from "./DashboardMetric";

describe("DashboardMetric", () => {
  it("renders the label and value", () => {
    render(<DashboardMetric label="Projects" value={4} />);
    expect(screen.getByText("Projects")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
  });

  it("renders an optional meta line", () => {
    render(<DashboardMetric label="Running" value={2} meta="5 sessions" />);
    expect(screen.getByText("5 sessions")).toBeInTheDocument();
  });

  it("uses the default tone for the value", () => {
    render(<DashboardMetric label="Projects" value={4} />);
    expect(screen.getByText("4")).toHaveClass("text-foreground");
    expect(screen.getByTestId("dashboard-metric")).toHaveAttribute("data-tone", "default");
  });

  it("uses the amber tone for the value", () => {
    render(<DashboardMetric label="Needs you" value={3} tone="amber" />);
    expect(screen.getByText("3")).toHaveClass("text-signal-amber");
    expect(screen.getByTestId("dashboard-metric")).toHaveAttribute("data-tone", "amber");
  });

  it("renders an optional icon", () => {
    render(<DashboardMetric label="Needs you" value={1} icon={Bell} />);
    expect(screen.getByTestId("dashboard-metric").querySelector("svg")).toBeInTheDocument();
  });
});
