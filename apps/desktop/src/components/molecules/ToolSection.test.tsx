import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { ToolSection } from "./ToolSection";

const DEFAULT_PROPS = {
  label: "npm scripts",
  status: "done" as const,
  error: null,
  collapsed: false,
  isEmpty: false,
  emptyLabel: "No scripts.",
  onToggle: vi.fn(),
};

describe("ToolSection", () => {
  it("shows a loading spinner and label when status is idle", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="idle">
        <li>child</li>
      </ToolSection>,
    );
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a loading spinner and label when status is loading", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="loading">
        <li>child</li>
      </ToolSection>,
    );
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows the error message inline when status is error", async () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="error" error="boom">
        <li>child</li>
      </ToolSection>,
    );
    expect(screen.getByText("Couldn't load — boom")).toBeInTheDocument();
  });

  it("does not render a Retry action when onRetry is omitted", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="error" error="boom">
        <li>child</li>
      </ToolSection>,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("calls onRetry when the Retry action is clicked", () => {
    const onRetry = vi.fn();
    render(
      <ToolSection {...DEFAULT_PROPS} status="error" error="boom" onRetry={onRetry}>
        <li>child</li>
      </ToolSection>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows the empty label when status is done and isEmpty is true", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="done" isEmpty={true} emptyLabel="No matches.">
        <li>child</li>
      </ToolSection>,
    );
    expect(screen.getByText("No matches.")).toBeInTheDocument();
  });

  it("renders children when status is done and isEmpty is false", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} status="done" isEmpty={false}>
        <li>child item</li>
      </ToolSection>,
    );
    expect(screen.getByText("child item")).toBeInTheDocument();
  });

  it("hides body content when collapsed", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} collapsed={true}>
        <li>child item</li>
      </ToolSection>,
    );
    expect(screen.queryByText("child item")).not.toBeInTheDocument();
  });

  it("calls onToggle when the header button is clicked", () => {
    const onToggle = vi.fn();
    render(
      <ToolSection {...DEFAULT_PROPS} onToggle={onToggle}>
        <li>child</li>
      </ToolSection>,
    );
    fireEvent.click(screen.getByText("npm scripts"));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("exposes aria-expanded on the header and points aria-controls at the panel's id", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} collapsed={false}>
        <li>child</li>
      </ToolSection>,
    );
    const header = screen.getByRole("button", { name: "npm scripts" });
    expect(header).toHaveAttribute("aria-expanded", "true");

    const panelId = header.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)).toBeInTheDocument();
  });

  it("reflects aria-expanded=false and omits aria-controls when collapsed", () => {
    render(
      <ToolSection {...DEFAULT_PROPS} collapsed={true}>
        <li>child</li>
      </ToolSection>,
    );
    const header = screen.getByRole("button", { name: "npm scripts" });
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(header).not.toHaveAttribute("aria-controls");
  });
});
