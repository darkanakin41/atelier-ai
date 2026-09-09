import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillRow } from "./SkillRow";

const row = { name: "pdf-tools", description: "Extract & fill PDF forms", badge: "local" as const };

describe("SkillRow", () => {
  it("renders name, description, and badge", () => {
    render(<SkillRow skill={row} onSelect={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("Extract & fill PDF forms")).toBeInTheDocument();
    expect(screen.getByText("Local")).toBeInTheDocument();
  });
  it("calls onSelect with the name when clicked", () => {
    const onSelect = vi.fn();
    render(<SkillRow skill={row} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });

  it("shows the plugin name in the badge for a plugin-only skill", () => {
    const pluginRow = {
      name: "capture-note",
      description: "Save a note",
      badge: "plugin" as const,
      plugin: { present: true, hash: "h4", plugin: "obsidian-tools", source: "obsidian-tools (dark-tools)" },
    };
    render(<SkillRow skill={pluginRow} onSelect={() => {}} />);
    expect(screen.getByText("obsidian-tools")).toBeInTheDocument();
    expect(screen.queryByText("Plugin")).not.toBeInTheDocument();
  });

  it("falls back to the generic Plugin badge when a plugin-badged row has no plugin metadata", () => {
    const pluginRow = { name: "capture-note", description: "Save a note", badge: "plugin" as const };
    render(<SkillRow skill={pluginRow} onSelect={() => {}} />);
    expect(screen.getByText("Plugin")).toBeInTheDocument();
  });
});
