import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import type { MergedSkill } from "@/lib/mergeSkills";

const mocks = vi.hoisted(() => ({
  useSessionContext: vi.fn(),
}));

vi.mock("@/lib/useSessionContext", () => ({
  useSessionContext: mocks.useSessionContext,
}));

import { ContextInspector } from "./ContextInspector";

const skill = (name: string, badge: MergedSkill["badge"]): MergedSkill => ({
  name,
  description: "",
  badge,
});

describe("ContextInspector", () => {
  it("shows a placeholder when there is no active agent session", () => {
    mocks.useSessionContext.mockReturnValue({ turns: [], files: [] });
    render(
      <ContextInspector
        sessionId="s1"
        cwd="/repo"
        claudeSessionId={undefined}
        skills={[]}
        skillsStatus="done"
      />,
    );
    expect(screen.getByText("No active agent session to inspect.")).toBeInTheDocument();
  });

  it("renders transcript turns and referenced files", () => {
    mocks.useSessionContext.mockReturnValue({
      turns: [
        { role: "user", text: "Fix the bug" },
        { role: "assistant", text: "On it." },
      ],
      files: ["/repo/src/a.ts", "/repo/src/b.ts"],
    });
    render(
      <ContextInspector
        sessionId="s1"
        cwd="/repo"
        claudeSessionId="csid"
        skills={[]}
        skillsStatus="done"
      />,
    );
    expect(screen.getByText("Fix the bug")).toBeInTheDocument();
    expect(screen.getByText("On it.")).toBeInTheDocument();
    expect(screen.getByText("/repo/src/a.ts")).toBeInTheDocument();
    expect(screen.getByText("/repo/src/b.ts")).toBeInTheDocument();
  });

  it("shows empty-state hints when there are no turns or files", () => {
    mocks.useSessionContext.mockReturnValue({ turns: [], files: [] });
    render(
      <ContextInspector sessionId="s1" cwd="/repo" claudeSessionId="csid" skills={[]} skillsStatus="done" />,
    );
    expect(screen.getByText("No transcript turns yet.")).toBeInTheDocument();
    expect(screen.getByText("No files referenced yet.")).toBeInTheDocument();
    expect(screen.getByText("No skills active for this workspace.")).toBeInTheDocument();
  });

  it("only lists skills that are actually present locally (excludes server-only 'available')", () => {
    mocks.useSessionContext.mockReturnValue({ turns: [], files: [] });
    render(
      <ContextInspector
        sessionId="s1"
        cwd="/repo"
        claudeSessionId="csid"
        skills={[skill("installed-skill", "installed"), skill("remote-only", "available"), skill("local-skill", "local")]}
        skillsStatus="done"
      />,
    );
    expect(screen.getByText("installed-skill")).toBeInTheDocument();
    expect(screen.getByText("local-skill")).toBeInTheDocument();
    expect(screen.queryByText("remote-only")).not.toBeInTheDocument();
  });

  it("shows a loading hint for the skills section while skills are loading", () => {
    mocks.useSessionContext.mockReturnValue({ turns: [], files: [] });
    render(
      <ContextInspector sessionId="s1" cwd="/repo" claudeSessionId="csid" skills={[]} skillsStatus="loading" />,
    );
    expect(screen.getAllByText("Loading…")).toHaveLength(1);
  });
});
