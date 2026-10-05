import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockSettingsState = vi.hoisted(() => ({
  defaultAgentId: "claude" as string,
  loaded: true,
  onboardingTipsDismissed: false,
  update: vi.fn(),
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof mockSettingsState) => unknown) => sel(mockSettingsState),
}));

vi.mock("@/components/RemoteFolderPicker", () => ({
  RemoteFolderPicker: ({ host, value, onChange }: { host: string; value: string; onChange: (v: string) => void }) => (
    <input id="remote-folder" aria-label={`Folder on ${host}`} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

const mockWriteText = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));
const mockOpenUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));

import { DashboardFirstRun } from "./DashboardFirstRun";
import { useSshHosts } from "@/store/sshHosts";
import { useAgentAvailability } from "@/store/agentAvailability";

const PROPS = {
  onOpenFolder: vi.fn(),
  onOpenRemoteFolder: vi.fn(),
  onImportWorkspace: vi.fn(),
  onAddSshHost: vi.fn(),
};

const NONE_INSTALLED = { claude: false, opencode: false, codex: false, pi: false };

beforeEach(() => {
  vi.clearAllMocks();
  mockSettingsState.defaultAgentId = "claude";
  mockSettingsState.loaded = true;
  mockSettingsState.onboardingTipsDismissed = false;
  mockWriteText.mockResolvedValue(undefined);
  useSshHosts.setState({ hosts: [] });
  useAgentAvailability.setState({ availability: {}, checked: false, recheck: vi.fn().mockResolvedValue(undefined) });
});

describe("DashboardFirstRun agent check", () => {
  it("shows no install hint and keeps Open enabled before the install check has run", () => {
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.queryByText(/isn't installed/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder…" })).toBeEnabled();
  });

  it("shows no install hint when the default agent is installed", () => {
    useAgentAvailability.setState({ availability: { ...NONE_INSTALLED, claude: true }, checked: true });
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.queryByText(/isn't installed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("names the missing agent, shows its install command and disables Open when no agent is installed", async () => {
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.getByRole("status")).toHaveTextContent("Claude Code isn't installed on this machine.");
    expect(screen.getByText("npm install -g @anthropic-ai/claude-code")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Claude Code install guide" }));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://docs.claude.com/en/docs/claude-code");
    const open = screen.getByRole("button", { name: "Open a folder…" });
    expect(open).toBeDisabled();
    expect(open).toHaveAccessibleDescription("Install Claude Code to open a local folder.");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
  });

  it("copies the install command", async () => {
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Copy install command" }));
    expect(mockWriteText).toHaveBeenCalledWith("npm install -g @anthropic-ai/claude-code");
    expect(toastSuccess).toHaveBeenCalledWith("Install command copied");
  });

  it("reports a failed copy", async () => {
    mockWriteText.mockRejectedValue(new Error("denied"));
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Copy install command" }));
    expect(toastError).toHaveBeenCalledWith("Couldn't copy the install command");
  });

  it("re-runs the install check on Check again and says so when the agent is still missing", async () => {
    const recheck = vi.fn().mockResolvedValue(undefined);
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true, recheck });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Still not found.")).toBeInTheDocument();
  });

  it("drops the hint and re-enables Open once a recheck finds the agent", async () => {
    const recheck = vi.fn(async () => {
      useAgentAvailability.setState({ availability: { ...NONE_INSTALLED, claude: true }, checked: true });
    });
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true, recheck });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Check again" }));
    expect(screen.queryByText(/isn't installed/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder…" })).toBeEnabled();
  });

  it("offers another installed agent when the default is missing, and opens with it once picked", async () => {
    useAgentAvailability.setState({ availability: { ...NONE_INSTALLED, opencode: true }, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.getByRole("status")).toHaveTextContent("Install it, or pick an installed agent below.");
    const open = screen.getByRole("button", { name: "Open a folder…" });
    expect(open).toBeDisabled();
    expect(open).toHaveAccessibleDescription("Pick an installed agent to open a local folder.");

    await user.click(screen.getByRole("radio", { name: "OpenCode" }));
    expect(open).toBeEnabled();
    expect(screen.getByText("Pick a folder. Atelier starts OpenCode in it.")).toBeInTheDocument();
    await user.click(open);
    expect(PROPS.onOpenFolder).toHaveBeenCalledWith("opencode");
  });

  it("follows the saved default agent once settings finish loading after mount", async () => {
    mockSettingsState.loaded = false;
    useAgentAvailability.setState({ availability: { ...NONE_INSTALLED, opencode: true }, checked: true });
    const user = userEvent.setup();
    const { rerender } = render(<DashboardFirstRun {...PROPS} />);
    expect(screen.getByRole("button", { name: "Open a folder…" })).toBeDisabled();

    mockSettingsState.loaded = true;
    mockSettingsState.defaultAgentId = "opencode";
    rerender(<DashboardFirstRun {...PROPS} />);

    expect(screen.queryByText(/isn't installed/)).not.toBeInTheDocument();
    expect(screen.getByText("Pick a folder. Atelier starts OpenCode in it.")).toBeInTheDocument();
    const open = screen.getByRole("button", { name: "Open a folder…" });
    expect(open).toBeEnabled();
    await user.click(open);
    expect(PROPS.onOpenFolder).toHaveBeenCalledWith("opencode");
  });
});

describe("DashboardFirstRun tips", () => {
  it("waits for settings to load so dismissed tips don't flash", () => {
    mockSettingsState.loaded = false;
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.queryByRole("region", { name: "Tips" })).not.toBeInTheDocument();
  });

  it("shows the shortcut tips until dismissed", () => {
    render(<DashboardFirstRun {...PROPS} />);
    const tips = screen.getByRole("region", { name: "Tips" });
    expect(tips).toHaveTextContent("Command palette");
    expect(tips).toHaveTextContent("All keyboard shortcuts");
    expect(tips).toHaveTextContent("Jump to the next session that needs you");
  });

  it("persists the dismissal through settings", async () => {
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Dismiss tips" }));
    expect(mockSettingsState.update).toHaveBeenCalledWith({ onboardingTipsDismissed: true });
  });

  it("stays hidden once dismissed", () => {
    mockSettingsState.onboardingTipsDismissed = true;
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.queryByRole("region", { name: "Tips" })).not.toBeInTheDocument();
  });
});

describe("DashboardFirstRun remote", () => {
  it("offers Add an SSH host when no host is configured", async () => {
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Add an SSH host" }));
    expect(PROPS.onAddSshHost).toHaveBeenCalledTimes(1);
  });

  it("offers a local folder and a folder on each host once hosts exist", () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }, { alias: "lab" }] });
    render(<DashboardFirstRun {...PROPS} />);
    expect(screen.getByRole("button", { name: "Open a folder…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder on prod…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder on lab…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add an SSH host" })).not.toBeInTheDocument();
  });

  it("opens the picked remote folder on that host", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder on prod…" }));
    const open = screen.getByRole("button", { name: "Open" });
    expect(open).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Folder on prod" }), "/srv/api");
    await user.click(open);
    expect(PROPS.onOpenRemoteFolder).toHaveBeenCalledWith("prod", "/srv/api", "claude");
    expect(screen.getByRole("button", { name: "Open a folder on prod…" })).toBeInTheDocument();
  });

  it("keeps remote folders openable even when no agent is installed locally", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    useAgentAvailability.setState({ availability: NONE_INSTALLED, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder on prod…" }));
    await user.type(screen.getByRole("textbox", { name: "Folder on prod" }), "/srv/api");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(PROPS.onOpenRemoteFolder).toHaveBeenCalledWith("prod", "/srv/api", "claude");
  });

  it("opens remote folders with the default agent, not a locally-picked fallback, and says which", async () => {
    mockSettingsState.defaultAgentId = "opencode";
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    useAgentAvailability.setState({ availability: { ...NONE_INSTALLED, claude: true }, checked: true });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("radio", { name: "Claude Code" }));
    await user.click(screen.getByRole("button", { name: "Open a folder on prod…" }));
    expect(screen.getByText("Starts OpenCode on prod.")).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Folder on prod" }), "/srv/api");
    await user.click(screen.getByRole("button", { name: "Open" }));
    expect(PROPS.onOpenRemoteFolder).toHaveBeenCalledWith("prod", "/srv/api", "opencode");
  });

  it("cancels the remote picker without opening anything", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod" }] });
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder on prod…" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(PROPS.onOpenRemoteFolder).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Folder on prod" })).not.toBeInTheDocument();
  });

  it("forwards Import workspace", async () => {
    const user = userEvent.setup();
    render(<DashboardFirstRun {...PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    expect(PROPS.onImportWorkspace).toHaveBeenCalledTimes(1);
  });
});
