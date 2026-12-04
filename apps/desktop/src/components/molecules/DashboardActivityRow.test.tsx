import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardActivityRow } from "./DashboardActivityRow";

describe("DashboardActivityRow", () => {
  it("renders the message, type dot and relative time", () => {
    render(<DashboardActivityRow type="blocked" message="atelier-ai — Claude — Needs your input" time="6m" />);
    expect(screen.getByText("atelier-ai — Claude — Needs your input")).toBeInTheDocument();
    expect(screen.getByText("6m")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "blocked" })).toBeInTheDocument();
  });

  it("is a button when onOpen is provided", () => {
    const onOpen = vi.fn();
    render(<DashboardActivityRow type="done" message="Finished" time="2m" onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("falls back to an idle dot for unknown event types", () => {
    render(<DashboardActivityRow type="something" message="Event" time="1m" />);
    expect(screen.getByRole("img", { name: "idle" })).toBeInTheDocument();
  });
});
