import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const writeText = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { MachineSyncRunCard } from "./MachineSyncRunCard";
import type { SyncRun } from "@/store/machineSync";
import type { SyncStep } from "@/lib/profileDrift";

const step = (id: string, title: string, command: string): SyncStep => ({
  id,
  kind: "agent",
  agentId: "claude",
  action: "install",
  rule: { kind: "latest" },
  title,
  command,
});

const RUN: SyncRun = {
  profileName: "Workstation",
  startedAt: 0,
  steps: [
    { step: step("a", "Update Claude Code", "claude update"), status: "running", lastLine: "Downloading 40%" },
    { step: step("b", "Install OpenCode (Latest)", "curl opencode"), status: "queued" },
    {
      step: step("c", "Install Pi", "curl pi"),
      status: "failed",
      error: "Exited with status 127",
      command: "curl pi",
      output: "bash: curl: command not found",
    },
  ],
};

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
});

describe("MachineSyncRunCard", () => {
  it("shows the last output line of the running step and the queued ones", () => {
    render(<MachineSyncRunCard run={RUN} onRetry={vi.fn()} />);
    const [running, queued] = screen.getAllByRole("listitem");
    expect(running).toHaveTextContent("Downloading 40%");
    expect(running).toHaveTextContent("Running");
    expect(queued).toHaveTextContent("Waits for the step above");
    expect(queued).toHaveTextContent("Queued");
  });

  it("shows a failure's cause, command and output, with Retry and Copy command", async () => {
    const onRetry = vi.fn();
    const user = userEvent.setup();
    render(<MachineSyncRunCard run={RUN} onRetry={onRetry} />);
    const failed = screen.getAllByRole("listitem")[2];
    expect(failed).toHaveTextContent("Exited with status 127");
    expect(within(failed).getByText(/\$ curl pi\s+bash: curl: command not found/)).toBeInTheDocument();

    await user.click(within(failed).getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("c");
    await user.click(within(failed).getByRole("button", { name: "Copy command" }));
    expect(writeText).toHaveBeenCalledWith("curl pi");
    expect(toast.success).toHaveBeenCalledWith("Command copied");
  });
});
