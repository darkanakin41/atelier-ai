import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { settingsState, updateHost } = vi.hoisted(() => ({
  settingsState: { defaultAgentId: "claude", localWorkspaceRoot: undefined as string | undefined, update: vi.fn() },
  updateHost: vi.fn(),
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof settingsState) => unknown) => sel(settingsState),
}));
vi.mock("@/store/sshHosts", () => ({
  useSshHosts: (sel: (s: { updateHost: typeof updateHost }) => unknown) => sel({ updateHost }),
}));

import { MachineDefaultsTab } from "./MachineDefaultsTab";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  settingsState.localWorkspaceRoot = undefined;
});

describe("MachineDefaultsTab", () => {
  it("edits the global default agent and the local root for this machine", async () => {
    const user = userEvent.setup();
    render(<MachineDefaultsTab />);

    await user.click(screen.getByRole("combobox", { name: "Default agent" }));
    await user.click(screen.getByRole("option", { name: "OpenCode" }));
    expect(settingsState.update).toHaveBeenCalledWith({ defaultAgentId: "opencode" });

    await user.type(screen.getByLabelText("Workspace root folder"), "/home/me/src{Enter}");
    expect(settingsState.update).toHaveBeenCalledWith({ localWorkspaceRoot: "/home/me/src" });
  });

  it("stores a host's own agent and root, and can return it to the global default", async () => {
    const user = userEvent.setup();
    render(<MachineDefaultsTab host={{ alias: "forge", defaultAgentId: "codex", workspaceRoot: "~/old" }} />);

    expect(screen.getByRole("combobox", { name: "Default agent" })).toHaveTextContent("Codex");
    await user.click(screen.getByRole("combobox", { name: "Default agent" }));
    await user.click(screen.getByRole("option", { name: "Global default (Claude Code)" }));
    expect(updateHost).toHaveBeenCalledWith("forge", { defaultAgentId: undefined });

    await user.clear(screen.getByLabelText("Workspace root folder"));
    await user.tab();
    expect(updateHost).toHaveBeenCalledWith("forge", { workspaceRoot: undefined });
  });

  it("does not write an unchanged root", async () => {
    const user = userEvent.setup();
    render(<MachineDefaultsTab host={{ alias: "forge", workspaceRoot: "~/src" }} />);
    await user.click(screen.getByLabelText("Workspace root folder"));
    await user.tab();
    expect(updateHost).not.toHaveBeenCalled();
  });
});
