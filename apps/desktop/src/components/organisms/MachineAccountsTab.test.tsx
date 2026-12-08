import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@/components/molecules/ManagedAccountsSection", () => ({
  ManagedAccountsSection: ({ host }: { host?: string }) => <p>managed accounts on {host ?? "local"}</p>,
}));

import { MachineAccountsTab } from "./MachineAccountsTab";

beforeEach(() => {
  invoke.mockReset();
});

describe("MachineAccountsTab", () => {
  it("shows the host's current Claude login and its managed accounts", async () => {
    invoke.mockResolvedValue({ status: "ok", email: "dev@example.com", organizationName: "Acme", displayName: null });
    render(<MachineAccountsTab host="forge" machineName="forge" />);

    expect(await screen.findByText("dev@example.com")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("read_remote_claude_account", { host: "forge", configDir: null });
    expect(screen.getByText("managed accounts on forge")).toBeInTheDocument();
  });

  it("reads this machine's login locally and says when the read fails", async () => {
    invoke.mockRejectedValue("boom");
    render(<MachineAccountsTab machineName="This machine" />);

    expect(await screen.findByText("Connection failed")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("read_local_claude_account", { configDir: null });
  });
});
