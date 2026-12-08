import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NewSessionSplitButton } from "./NewSessionSplitButton";
import { useAgentAvailability } from "@/store/agentAvailability";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => {
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("NewSessionSplitButton", () => {
  it("opens a session with the default agent on the main click", async () => {
    const onNewSession = vi.fn();
    render(<NewSessionSplitButton defaultAgentId="claude" onNewSession={onNewSession} />);
    await userEvent.click(screen.getByRole("button", { name: "New Claude Code session" }));
    expect(onNewSession).toHaveBeenCalledWith("claude");
  });

  it("opens a session with the agent picked from the caret menu", async () => {
    const onNewSession = vi.fn();
    render(<NewSessionSplitButton defaultAgentId="claude" onNewSession={onNewSession} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose the agent for a new session" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "OpenCode" }));
    expect(onNewSession).toHaveBeenCalledWith("opencode");
  });

  it("disables an agent that is not installed", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const onNewSession = vi.fn();
    render(<NewSessionSplitButton defaultAgentId="claude" onNewSession={onNewSession} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose the agent for a new session" }));
    const item = await screen.findByRole("menuitem", { name: "OpenCode (not installed)" });
    expect(item).toHaveAttribute("aria-disabled", "true");
  });
});
