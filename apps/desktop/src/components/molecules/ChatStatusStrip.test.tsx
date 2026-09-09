import { describe, it, expect, vi, beforeAll } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";
import { ChatStatusStrip } from "./ChatStatusStrip";
import type { GitRepoInfo } from "@/lib/gitRepoInfo";
import type { UsageIndicator } from "@/lib/useUsageWarning";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

describe("ChatStatusStrip", () => {
  it("shows the project name and 'plan mode' by default", () => {
    render(<ChatStatusStrip projectName="atelier-ai" />);
    expect(screen.getByText("atelier-ai")).toBeInTheDocument();
    expect(screen.getByText("plan mode")).toBeInTheDocument();
  });

  it("omits the model segment when none is given", () => {
    render(<ChatStatusStrip projectName="atelier-ai" />);
    expect(screen.queryByText("opus")).not.toBeInTheDocument();
  });

  it("shows the model when given", () => {
    render(<ChatStatusStrip projectName="atelier-ai" model="opus" />);
    expect(screen.getByText("opus")).toBeInTheDocument();
  });

  it("shows the mode a --permission-mode override in extraArgs actually puts the turn in", () => {
    render(<ChatStatusStrip projectName="atelier-ai" extraArgs="--permission-mode bypassPermissions" />);
    expect(screen.getByText("bypassPermissions mode")).toBeInTheDocument();
    expect(screen.queryByText("plan mode")).not.toBeInTheDocument();
  });

  it("reads a --permission-mode=value override too", () => {
    render(<ChatStatusStrip projectName="atelier-ai" extraArgs="--verbose --permission-mode=acceptEdits" />);
    expect(screen.getByText("acceptEdits mode")).toBeInTheDocument();
  });

  it("takes the last --permission-mode when extraArgs repeats it, matching the CLI's last-flag-wins parsing", () => {
    render(
      <ChatStatusStrip projectName="atelier-ai" extraArgs="--permission-mode acceptEdits --permission-mode plan" />,
    );
    expect(screen.getByText("plan mode")).toBeInTheDocument();
  });

  it("stays on plan mode for extraArgs that don't touch the permission mode", () => {
    render(<ChatStatusStrip projectName="atelier-ai" extraArgs="--add-dir /tmp" />);
    expect(screen.getByText("plan mode")).toBeInTheDocument();
  });

  it("renders the model as a dropdown when onModelChange is given, defaulting to 'Pane default'", () => {
    render(<ChatStatusStrip projectName="atelier-ai" onModelChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent("Pane default");
  });

  it("shows the current model selected in the dropdown", () => {
    render(<ChatStatusStrip projectName="atelier-ai" model="opus" onModelChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent("Opus");
  });

  it("emits the chosen model alias, or undefined for Pane default, and takes effect on the next send with no relaunch (chat mode spawns fresh per turn)", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    render(<ChatStatusStrip projectName="atelier-ai" model="opus" onModelChange={onModelChange} />);
    await user.click(screen.getByRole("combobox", { name: "Model" }));
    await user.click(screen.getByRole("option", { name: "Sonnet" }));
    expect(onModelChange).toHaveBeenCalledWith("sonnet");

    await user.click(screen.getByRole("combobox", { name: "Model" }));
    await user.click(screen.getByRole("option", { name: "Pane default" }));
    expect(onModelChange).toHaveBeenCalledWith(undefined);
  });

  it("shows a pane's configured model truthfully even when it isn't one of the three known aliases, instead of mislabeling it as 'Pane default' (regression: a full model id like claude-sonnet-4-8 failed the alias check and silently rendered as Pane default)", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    render(<ChatStatusStrip projectName="atelier-ai" model="claude-sonnet-4-8" onModelChange={onModelChange} />);
    const combobox = screen.getByRole("combobox", { name: "Model" });
    expect(combobox).toHaveTextContent("claude-sonnet-4-8");
    expect(combobox).not.toHaveTextContent("Pane default");

    // Switching away from it and back doesn't crash or lose the custom item.
    await user.click(combobox);
    await user.click(screen.getByRole("option", { name: "Opus" }));
    expect(onModelChange).toHaveBeenCalledWith("opus");
  });

  it("renders the permission mode as a dropdown when onModeChange is given, defaulting to 'Plan'", () => {
    render(<ChatStatusStrip projectName="atelier-ai" onModeChange={vi.fn()} />);
    expect(screen.getByRole("combobox", { name: "Permission mode" })).toHaveTextContent("Plan");
  });

  it("shows the current mode selected in the dropdown, reading it from extraArgs", () => {
    render(
      <ChatStatusStrip
        projectName="atelier-ai"
        extraArgs="--permission-mode acceptEdits"
        onModeChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Permission mode" })).toHaveTextContent("Accept edits");
  });

  it("emits the raw mode value for Accept edits", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    render(<ChatStatusStrip projectName="atelier-ai" onModeChange={onModeChange} />);
    await user.click(screen.getByRole("combobox", { name: "Permission mode" }));
    await user.click(screen.getByRole("option", { name: "Accept edits" }));
    expect(onModeChange).toHaveBeenCalledWith("acceptEdits");
  });

  it("emits an explicit 'plan' when Plan is selected, never undefined (regression: clearing to undefined let a pane's own configured Extra arguments override the choice, so selecting Plan silently failed to force plan mode when extraArgs already pinned something laxer — reported live 2026-09-09)", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    render(
      <ChatStatusStrip
        projectName="atelier-ai"
        extraArgs="--permission-mode bypassPermissions"
        onModeChange={onModeChange}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Permission mode" }));
    await user.click(screen.getByRole("option", { name: "Plan" }));
    expect(onModeChange).toHaveBeenCalledWith("plan");
  });

  it("shows a mode reached some other way (e.g. typed into Extra arguments, a hypothetical future CLI mode this list doesn't know) truthfully instead of silently falling back to Plan", () => {
    render(
      <ChatStatusStrip
        projectName="atelier-ai"
        extraArgs="--permission-mode someFutureMode"
        onModeChange={vi.fn()}
      />,
    );
    const combobox = screen.getByRole("combobox", { name: "Permission mode" });
    expect(combobox).toHaveTextContent("someFutureMode");
    expect(combobox).not.toHaveTextContent("Plan");
  });

  it("offers Bypass permissions as a real, selectable mode", async () => {
    const user = userEvent.setup();
    const onModeChange = vi.fn();
    render(<ChatStatusStrip projectName="atelier-ai" onModeChange={onModeChange} />);
    await user.click(screen.getByRole("combobox", { name: "Permission mode" }));
    await user.click(screen.getByRole("option", { name: "Bypass permissions" }));
    expect(onModeChange).toHaveBeenCalledWith("bypassPermissions");
  });

  it("recognizes bypassPermissions read from extraArgs as the real mode, not the custom fallback", () => {
    render(
      <ChatStatusStrip
        projectName="atelier-ai"
        extraArgs="--permission-mode bypassPermissions"
        onModeChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("combobox", { name: "Permission mode" })).toHaveTextContent("Bypass permissions");
  });

  it("shows the branch when gitInfo is a repo", () => {
    const gitInfo: GitRepoInfo = { isRepo: true, branch: "feat/509", dirtyCount: 0, worktrees: [] };
    render(<ChatStatusStrip projectName="atelier-ai" gitInfo={gitInfo} />);
    expect(screen.getByText("feat/509")).toBeInTheDocument();
  });

  it("omits the branch badge when gitInfo is not a repo, still loading (undefined), or absent", () => {
    const notRepo: GitRepoInfo = { isRepo: false, branch: null, dirtyCount: 0, worktrees: [] };
    const { rerender } = render(<ChatStatusStrip projectName="atelier-ai" gitInfo={notRepo} />);
    expect(screen.queryByTitle(/^Branch:/)).not.toBeInTheDocument();

    rerender(<ChatStatusStrip projectName="atelier-ai" gitInfo={null} />);
    expect(screen.queryByTitle(/^Branch:/)).not.toBeInTheDocument();

    rerender(<ChatStatusStrip projectName="atelier-ai" />);
    expect(screen.queryByTitle(/^Branch:/)).not.toBeInTheDocument();
  });

  it("shows the account quota badge when usage is given", () => {
    const usage: UsageIndicator = { source: "quota", level: "ok", percent: 42, resetsAt: null, window: "5h", machine: "local" };
    render(<ChatStatusStrip projectName="atelier-ai" usage={usage} />);
    expect(screen.getByText("42%")).toBeInTheDocument();
  });

  it("omits the quota badge when usage is not given", () => {
    render(<ChatStatusStrip projectName="atelier-ai" />);
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
  });

  it("omits the debug console toggle when onDebugConsoleChange is not given", () => {
    render(<ChatStatusStrip projectName="atelier-ai" />);
    expect(screen.queryByRole("button", { name: "Debug console" })).not.toBeInTheDocument();
  });

  it("renders the debug console toggle unpressed by default, and toggles it on click", async () => {
    const user = userEvent.setup();
    const onDebugConsoleChange = vi.fn();
    render(<ChatStatusStrip projectName="atelier-ai" debugConsole={false} onDebugConsoleChange={onDebugConsoleChange} />);
    const toggle = screen.getByRole("button", { name: "Debug console" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    await user.click(toggle);
    expect(onDebugConsoleChange).toHaveBeenCalledWith(true);
  });

  it("shows the debug console toggle as pressed when debugConsole is true", () => {
    render(<ChatStatusStrip projectName="atelier-ai" debugConsole onDebugConsoleChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Debug console" })).toHaveAttribute("aria-pressed", "true");
  });
});
