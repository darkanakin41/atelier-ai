import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatSlashMenu } from "./ChatSlashMenu";
import type { MergedSkill } from "@/lib/mergeSkills";

const skills: MergedSkill[] = [
  { name: "vault-search", description: "Recall notes by topic", badge: "local" },
  { name: "capture-note", description: "Save a permanent note", badge: "local" },
];

describe("ChatSlashMenu", () => {
  it("shows a 'no matching skills' message when the list is empty", () => {
    render(<ChatSlashMenu skills={[]} activeIndex={0} onSelect={vi.fn()} />);
    expect(screen.getByText("No matching skills.")).toBeInTheDocument();
  });

  it("lists each skill's name and description", () => {
    render(<ChatSlashMenu skills={skills} activeIndex={0} onSelect={vi.fn()} />);
    expect(screen.getByText("/vault-search")).toBeInTheDocument();
    expect(screen.getByText("Recall notes by topic")).toBeInTheDocument();
    expect(screen.getByText("/capture-note")).toBeInTheDocument();
  });

  it("marks the active row as selected", () => {
    render(<ChatSlashMenu skills={skills} activeIndex={1} onSelect={vi.fn()} />);
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("calls onSelect with the skill's name when clicked", () => {
    const onSelect = vi.fn();
    render(<ChatSlashMenu skills={skills} activeIndex={0} onSelect={onSelect} />);
    screen.getByText("/capture-note").closest("button")!.click();
    expect(onSelect).toHaveBeenCalledWith("capture-note");
  });

  it("shows the plugin name in the badge for a plugin-provided skill", () => {
    const pluginSkills: MergedSkill[] = [
      {
        name: "capture-note",
        description: "Save a note",
        badge: "plugin",
        plugin: { present: true, hash: "h4", plugin: "obsidian-tools", source: "obsidian-tools (dark-tools)" },
      },
    ];
    render(<ChatSlashMenu skills={pluginSkills} activeIndex={0} onSelect={vi.fn()} />);
    expect(screen.getByText("obsidian-tools")).toBeInTheDocument();
    expect(screen.queryByText("Plugin")).not.toBeInTheDocument();
  });
});
