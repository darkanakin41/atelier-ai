import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CommandPaletteModeLegend } from "./CommandPaletteModeLegend";

describe("CommandPaletteModeLegend", () => {
  it("exposes itself as a labelled group", () => {
    render(<CommandPaletteModeLegend activeMode={null} workspaceAvailable />);
    expect(screen.getByRole("group", { name: "Search prefixes" })).toBeInTheDocument();
  });

  it("renders every prefix with its label", () => {
    render(<CommandPaletteModeLegend activeMode={null} workspaceAvailable />);
    expect(screen.getByText(">")).toBeInTheDocument();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("#")).toBeInTheDocument();
    expect(screen.getByText("Projects")).toBeInTheDocument();
    expect(screen.getByText("/")).toBeInTheDocument();
    expect(screen.getByText("Files")).toBeInTheDocument();
    expect(screen.getByText("!")).toBeInTheDocument();
    expect(screen.getByText("Scripts")).toBeInTheDocument();
  });

  it("highlights the active mode's label", () => {
    render(<CommandPaletteModeLegend activeMode="files" workspaceAvailable />);
    expect(screen.getByText("Files").className).toContain("text-foreground");
    expect(screen.getByText("Actions").className).toContain("text-subtle-foreground");
  });

  it("highlights nothing when no mode is active", () => {
    render(<CommandPaletteModeLegend activeMode={null} workspaceAvailable />);
    expect(screen.getByText("Actions").className).toContain("text-subtle-foreground");
    expect(screen.getByText("Files").className).toContain("text-subtle-foreground");
  });

  it("dims and marks aria-disabled the Files and Scripts hints when no workspace is available", () => {
    render(<CommandPaletteModeLegend activeMode={null} workspaceAvailable={false} />);
    expect(screen.getByText("Files").className).toContain("text-faint-foreground");
    expect(screen.getByText("Files")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Scripts").className).toContain("text-faint-foreground");
    expect(screen.getByText("Scripts")).toHaveAttribute("aria-disabled", "true");
  });

  it("does not dim the workspace-independent hints when no workspace is available", () => {
    render(<CommandPaletteModeLegend activeMode={null} workspaceAvailable={false} />);
    expect(screen.getByText("Actions").className).toContain("text-subtle-foreground");
    expect(screen.getByText("Actions")).toHaveAttribute("aria-disabled", "false");
    expect(screen.getByText("Projects").className).toContain("text-subtle-foreground");
    expect(screen.getByText("Projects")).toHaveAttribute("aria-disabled", "false");
  });
});
