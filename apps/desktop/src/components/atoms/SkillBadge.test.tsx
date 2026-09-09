import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillBadge } from "./SkillBadge";

describe("SkillBadge", () => {
  it("renders the Local label", () => {
    render(<SkillBadge badge="local" />);
    expect(screen.getByText("Local")).toBeInTheDocument();
  });

  it("renders the Plugin label when no plugin name is given", () => {
    render(<SkillBadge badge="plugin" />);
    expect(screen.getByText("Plugin")).toBeInTheDocument();
  });

  it("renders the plugin name instead of the generic Plugin label when given", () => {
    render(<SkillBadge badge="plugin" pluginName="obsidian-tools" />);
    expect(screen.getByText("obsidian-tools")).toBeInTheDocument();
    expect(screen.queryByText("Plugin")).not.toBeInTheDocument();
  });

  it("ignores pluginName for the local badge", () => {
    render(<SkillBadge badge="local" pluginName="obsidian-tools" />);
    expect(screen.getByText("Local")).toBeInTheDocument();
    expect(screen.queryByText("obsidian-tools")).not.toBeInTheDocument();
  });

  it("falls back to the Plugin label for an empty pluginName", () => {
    render(<SkillBadge badge="plugin" pluginName="" />);
    expect(screen.getByText("Plugin")).toBeInTheDocument();
  });

  it("sets a title attribute with the full plugin name for truncation", () => {
    render(<SkillBadge badge="plugin" pluginName="obsidian-tools" />);
    expect(screen.getByText("obsidian-tools")).toHaveAttribute("title", "obsidian-tools");
  });
});
