import { describe, it, expect, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { MachineAgentsTab } from "./MachineAgentsTab";

const REPORT = {
  os: null,
  arch: null,
  agents: [
    { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" },
    { binary: "pi", path: "/usr/bin/pi", version: null },
  ],
};

describe("MachineAgentsTab", () => {
  it("lists every agent with its state, version and path", () => {
    render(<MachineAgentsTab machineName="forge" status="ready" report={REPORT} onRecheck={vi.fn()} />);

    const claude = screen.getByRole("row", { name: /Claude Code/ });
    expect(within(claude).getByText("Installed")).toBeInTheDocument();
    expect(within(claude).getByText("2.1.40")).toBeInTheDocument();
    expect(within(claude).getByText("/home/dev/.local/bin/claude")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /OpenCode/ })).getByText("Not found")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Pi Coding Agent/ })).getByText("Unknown")).toBeInTheDocument();
  });

  it("shows placeholder rows and a disabled check while detecting", () => {
    render(<MachineAgentsTab machineName="forge" status="loading" onRecheck={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
    expect(screen.getAllByRole("row")).toHaveLength(5);
  });

  it("shows each agent's profile rule and offers Update where a newer release can be fetched", async () => {
    const onUpdate = vi.fn();
    render(
      <MachineAgentsTab
        machineName="forge"
        status="ready"
        report={REPORT}
        onRecheck={vi.fn()}
        profile={{ rules: { claude: "Latest" }, updatable: ["claude"], busy: false, onUpdate }}
      />,
    );
    const claude = screen.getByRole("row", { name: /Claude Code/ });
    expect(within(claude).getByText("Latest")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Pi Coding Agent/ })).getByText("Not in profile")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /OpenCode/ })).queryByRole("button")).not.toBeInTheDocument();
    await userEvent.click(within(claude).getByRole("button", { name: "Update Claude Code" }));
    expect(onUpdate).toHaveBeenCalledWith("claude");
  });

  it("explains a failed check and checks again on request", async () => {
    const onRecheck = vi.fn();
    render(<MachineAgentsTab machineName="nas" status="error" error="SSH timed out" onRecheck={onRecheck} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't check the agents on nas: SSH timed out");
    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(onRecheck).toHaveBeenCalled();
  });
});
