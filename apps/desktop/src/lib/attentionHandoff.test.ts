import { describe, expect, it } from "vitest";
import { buildAttentionHandoffPrompt } from "./attentionHandoff";

const base = {
  workspaceName: "fix-auth",
  projectName: "atelier-ai",
  host: "buildbox",
  agentLabel: "Claude Code",
  sessionName: "Claude",
  summary: "Claude wants to run a Bash command",
};

describe("buildAttentionHandoffPrompt", () => {
  it("names the workspace, machine, tool and command", () => {
    const prompt = buildAttentionHandoffPrompt({
      ...base,
      tool: "Bash",
      command: "pnpm test:e2e",
    });
    expect(prompt).toContain("fix-auth · atelier-ai · buildbox");
    expect(prompt).toContain("Session: Claude (Claude Code)");
    expect(prompt).toContain("Blocked on: Bash — pnpm test:e2e");
    expect(prompt).toContain("Reason: Claude wants to run a Bash command");
    expect(prompt).toContain("Do not redo work that is already done.");
  });

  it("includes the options that were offered", () => {
    const prompt = buildAttentionHandoffPrompt({
      ...base,
      tool: "Bash",
      command: "pnpm build",
      options: ["Yes", "No, and tell Claude what to do differently"],
    });
    expect(prompt).toContain("Options offered: Yes / No, and tell Claude what to do differently");
  });

  it("adds detail only when it differs from the command", () => {
    const withSame = buildAttentionHandoffPrompt({ ...base, command: "pnpm test", detail: "pnpm test" });
    expect(withSame).not.toContain("Detail:");
    const withDifferent = buildAttentionHandoffPrompt({ ...base, command: "pnpm test", detail: "The suite is flaky" });
    expect(withDifferent).toContain("Detail: The suite is flaky");
  });

  it("falls back to a generic permission label and omits the host when local", () => {
    const prompt = buildAttentionHandoffPrompt({
      workspaceName: "scratch",
      projectName: "playground",
      host: undefined,
      agentLabel: undefined,
      sessionName: "Claude",
      summary: "Claude needs your input.",
    });
    expect(prompt).toContain("Workspace: scratch · playground");
    expect(prompt).toContain("Session: Claude");
    expect(prompt).toContain("Blocked on: permission");
  });
});
