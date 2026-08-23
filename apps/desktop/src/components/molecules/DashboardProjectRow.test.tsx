import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DashboardProjectRow } from "./DashboardProjectRow";

// The host branch renders MachineIndicator -> RemoteHostIcon, which needs a
// Radix TooltipProvider ancestor (the real app supplies one at the root).
function renderRow(props: Parameters<typeof DashboardProjectRow>[0]) {
  return render(
    <TooltipProvider>
      <DashboardProjectRow {...props} />
    </TooltipProvider>,
  );
}

describe("DashboardProjectRow", () => {
  it("renders the project name, workspace count, and agent labels", () => {
    renderRow({ name: "Atelier", workspaceCount: 2, agentIds: ["claude", "opencode"], onOpen: vi.fn() });
    expect(screen.getByText("Atelier")).toBeInTheDocument();
    expect(screen.getByText("2 workspaces")).toBeInTheDocument();
    expect(screen.getByText("Claude Code, OpenCode")).toBeInTheDocument();
  });

  it("shows singular 'workspace' for a count of 1 and omits the agent list when empty", () => {
    renderRow({ name: "Atelier", workspaceCount: 1, agentIds: [], onOpen: vi.fn() });
    expect(screen.getByText("1 workspace")).toBeInTheDocument();
    expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
  });

  it("renders the host alias as text when set", () => {
    renderRow({ name: "Remote", host: "prod", workspaceCount: 0, agentIds: [], onOpen: vi.fn() });
    expect(screen.getByText("prod")).toBeInTheDocument();
  });

  it("calls onOpen when clicked", async () => {
    const onOpen = vi.fn();
    const user = userEvent.setup();
    renderRow({ name: "Atelier", workspaceCount: 0, agentIds: [], onOpen });
    await user.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
