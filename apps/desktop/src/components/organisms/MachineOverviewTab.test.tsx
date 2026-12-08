import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MachineOverviewTab } from "./MachineOverviewTab";

const ENTRY = { key: "forge", host: "forge", name: "forge", address: "forge", workspaces: [], running: 0, blocked: 0, liveSessions: 0 };

function renderTab(props: Partial<React.ComponentProps<typeof MachineOverviewTab>> = {}) {
  const handlers = { onEditConnection: vi.fn(), onOpenWorkspace: vi.fn(), onNewWorkspace: vi.fn() };
  render(
    <MachineOverviewTab
      entry={ENTRY}
      connection={{ state: "online", lastSeenAt: Date.now() }}
      agents={{ status: "loading" }}
      layouts={{}}
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

describe("MachineOverviewTab", () => {
  it("shows the system and agents as checking until detection answers", () => {
    renderTab();
    expect(screen.getAllByText("Checking…")).toHaveLength(2);
    expect(screen.getByText("No workspaces on this machine yet.")).toBeInTheDocument();
  });

  it("summarises the system and the installed agents", () => {
    renderTab({
      agents: {
        status: "ready",
        report: { os: "Ubuntu 24.04 LTS", arch: "x86_64", agents: [{ binary: "claude", path: "/c", version: "2.1.40" }] },
      },
    });
    expect(screen.getByText("Ubuntu 24.04 LTS")).toBeInTheDocument();
    expect(screen.getByText("Claude Code 2.1.40")).toBeInTheDocument();
  });

  it("marks a workspace that needs you, counts live sessions, and shows nothing for an idle one", () => {
    const workspaces = [
      { id: "a", name: "api", folder: "~/api" },
      { id: "b", name: "web", folder: "~/web" },
      { id: "c", name: "docs", folder: "~/docs" },
    ] as unknown as typeof ENTRY.workspaces;
    const leaf = (id: string, status: string) => ({
      root: { id, type: "leaf", session: { sessionId: id, kind: "agent", status } },
      activeSessionId: id,
    });
    renderTab({
      entry: { ...ENTRY, workspaces },
      layouts: { a: leaf("a", "blocked"), b: leaf("b", "working") } as never,
    });
    expect(screen.getByRole("button", { name: /api/ })).toHaveTextContent("needs you");
    expect(screen.getByRole("button", { name: /web/ })).toHaveTextContent("1 session");
    expect(screen.getByRole("button", { name: /docs/ })).not.toHaveTextContent("session");
  });

  it("puts the SSH cause on screen when the machine is unreachable and links to the connection", async () => {
    const { onEditConnection } = renderTab({
      connection: { state: "unreachable", reason: "ssh: connect to host nas port 22: Connection timed out" },
      agents: { status: "error" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Connection timed out");
    expect(screen.getAllByText("Unknown")).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Edit connection" }));
    expect(onEditConnection).toHaveBeenCalled();
  });
});
