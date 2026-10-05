import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillDetail } from "./SkillDetail";

const skill = {
  name: "pdf-tools",
  description: "PDF",
  user: undefined,
  project: { present: true, hash: "h2" },
  badge: "local" as const,
};

const handlers = {
  scope: "project" as const,
  content: "",
  contentStatus: "done" as const,
  canOpenLocally: true,
  onBack: vi.fn(),
  onOpenInEditor: vi.fn(),
  onRevealInFolder: vi.fn(),
  onInsertIntoTerminal: vi.fn(),
};

describe("SkillDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the skill name as an h2", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    expect(screen.getByRole("heading", { level: 2, name: "pdf-tools" })).toBeInTheDocument();
  });

  it("shows the scope pill", () => {
    render(<SkillDetail skill={skill} {...handlers} scope="user" />);
    expect(screen.getByTestId("skill-scope")).toHaveTextContent("User ~/");
  });

  it("shows Installed for the present Project location and Not installed for the absent User location", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    expect(screen.getByTestId("skill-loc-user")).toHaveTextContent("Not installed");
    expect(screen.getByTestId("skill-loc-project")).toHaveTextContent("Installed");
    expect(screen.getByTestId("skill-loc-plugin")).toHaveTextContent("Not installed");
  });

  it("marks an installed location with the pulse dot and a missing one with the amber dot", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    expect(screen.getByRole("img", { name: "installed" })).toHaveAttribute("data-tone", "pulse");
    expect(screen.getAllByRole("img", { name: "not installed" })[0]).toHaveAttribute("data-tone", "amber");
  });

  it("shows the plugin source as the scope pill for a plugin-only skill", () => {
    const pluginSkill = {
      name: "capture-note",
      description: "Save a note",
      user: undefined,
      project: undefined,
      plugin: { present: true, hash: "h3", plugin: "obsidian-tools", source: "obsidian-tools (dark-tools)" },
      badge: "plugin" as const,
    };
    render(<SkillDetail skill={pluginSkill} {...handlers} scope="plugin" />);
    expect(screen.getByTestId("skill-scope")).toHaveTextContent("obsidian-tools (dark-tools)");
    expect(screen.getByTestId("skill-loc-plugin")).toHaveTextContent("Installed");
  });

  it("calls onBack", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it("calls onInsertIntoTerminal", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: /insert \/pdf-tools into terminal/i }));
    expect(handlers.onInsertIntoTerminal).toHaveBeenCalled();
  });

  it("calls onOpenInEditor and onRevealInFolder when local", () => {
    render(<SkillDetail skill={skill} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: /open in editor/i }));
    expect(handlers.onOpenInEditor).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /reveal in folder/i }));
    expect(handlers.onRevealInFolder).toHaveBeenCalled();
  });

  it("hides Open in editor and Reveal in folder for a remote workspace", () => {
    render(<SkillDetail skill={skill} {...handlers} canOpenLocally={false} />);
    expect(screen.queryByRole("button", { name: /open in editor/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reveal in folder/i })).not.toBeInTheDocument();
  });

  it("renders SKILL.md content as markdown when loaded", () => {
    render(<SkillDetail skill={skill} {...handlers} content={"# Heading\n\nBody text."} />);
    expect(screen.getByRole("heading", { level: 1, name: "Heading" })).toBeInTheDocument();
    expect(screen.getByText("Body text.")).toBeInTheDocument();
  });

  it("shows a loading message while content is loading", () => {
    render(<SkillDetail skill={skill} {...handlers} contentStatus="loading" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows an error message when content fails to load", () => {
    render(<SkillDetail skill={skill} {...handlers} contentStatus="error" />);
    expect(screen.getByText("Couldn't load SKILL.md.")).toBeInTheDocument();
  });

  it("shows a fallback message when the skill has no SKILL.md", () => {
    render(<SkillDetail skill={skill} {...handlers} content="" contentStatus="done" />);
    expect(screen.getByText("No SKILL.md in this skill.")).toBeInTheDocument();
  });
});
