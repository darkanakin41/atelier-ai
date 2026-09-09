import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillBadge } from "./SkillBadge";
import { labelColor } from "@/lib/ticketColors";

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

  it("colors a named plugin badge deterministically from its name, same as ticketColors' labelColor", () => {
    render(<SkillBadge badge="plugin" pluginName="obsidian-tools" />);
    // TruncatedText renders its own inner <span title>; the styled span is
    // its parent (the Chip itself).
    const chip = screen.getByText("obsidian-tools").parentElement!;
    const expected = labelColor("obsidian-tools");
    expect(chip).toHaveStyle({ color: expected.color, backgroundColor: expected.backgroundColor });
  });

  it("gives two different plugin names two different colors", () => {
    render(
      <>
        <SkillBadge badge="plugin" pluginName="obsidian-tools" />
        <SkillBadge badge="plugin" pluginName="code-review" />
      </>,
    );
    const a = screen.getByText("obsidian-tools").parentElement!;
    const b = screen.getByText("code-review").parentElement!;
    expect(a.style.color).not.toBe(b.style.color);
  });

  it("leaves the generic Local/Plugin badges on their existing semantic tone (no auto-generated color, no source name to color by)", () => {
    render(<SkillBadge badge="local" />);
    const chip = screen.getByText("Local").parentElement!;
    expect(chip).not.toHaveAttribute("style");
  });
});
