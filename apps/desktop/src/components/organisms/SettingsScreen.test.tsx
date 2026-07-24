import { useState } from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }));

vi.mock("@/store/settings", () => ({
  useSettings: vi.fn(),
}));

const mockBackendState = vi.hoisted(() => ({
  url: "http://localhost:3000",
  online: false,
  setUrl: vi.fn(),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel?: (s: typeof mockBackendState) => unknown) =>
    sel ? sel(mockBackendState) : mockBackendState,
}));

const { mockChangelogEntries } = vi.hoisted(() => ({ mockChangelogEntries: [] as unknown[] }));

vi.mock("@/lib/changelog", () => ({
  get CHANGELOG_ENTRIES() {
    return mockChangelogEntries;
  },
}));

const { useSettings } = await import("@/store/settings");
import { SettingsScreen } from "./SettingsScreen";
import { useAgentAvailability } from "@/store/agentAvailability";

function renderSettings(onClose: () => void = vi.fn(), initialTab = "general") {
  function Harness() {
    const [tab, setTab] = useState(initialTab);
    return <SettingsScreen onClose={onClose} activeTab={tab} onTabChange={setTab} />;
  }
  return render(<Harness />);
}

function setupSettings(terminalFontSize: number, terminalTheme = "atelier-dark") {
  vi.mocked(useSettings).mockReturnValue({
    defaultAgentId: "claude",
    terminalFontSize,
    terminalTheme,
    notifications: {
      enabled: true,
      onBlocked: true,
      onDone: true,
      toast: true,
      system: true,
      systemOnlyWhenUnfocused: true,
      sound: false,
    },
    loaded: true,
    load: vi.fn(),
    update: mockUpdate,
  } as ReturnType<typeof useSettings>);
}

beforeEach(() => {
  mockUpdate.mockReset();
  toastError.mockReset();
  invoke.mockReset();
  mockBackendState.url = "http://localhost:3000";
  mockBackendState.online = false;
  mockBackendState.setUrl.mockReset();
  setupSettings(14);
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("SettingsScreen — existing settings", () => {
  it("renders the settings title", () => {
    renderSettings();
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("shows the current font size", () => {
    setupSettings(16);
    renderSettings();
    expect(screen.getByText("16")).toBeInTheDocument();
  });

  it("renders the theme selector bound to the current theme", () => {
    setupSettings(14, "tokyo-night");
    renderSettings();
    expect(screen.getByText("Theme")).toBeInTheDocument();
    expect(screen.getByText("Tokyo Night")).toBeInTheDocument();
  });

  it("decrease button is disabled at the minimum (10)", () => {
    setupSettings(10);
    renderSettings();
    expect(screen.getByRole("button", { name: "Decrease font size" })).toBeDisabled();
  });

  it("increase button is disabled at the maximum (20)", () => {
    setupSettings(20);
    renderSettings();
    expect(screen.getByRole("button", { name: "Increase font size" })).toBeDisabled();
  });

  it("clicking decrease calls update with fontSize - 1", () => {
    setupSettings(14);
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Decrease font size" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 13 });
  });

  it("clicking increase calls update with fontSize + 1", () => {
    setupSettings(14);
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Increase font size" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 15 });
  });

  it("grays out an agent whose binary isn't installed in the default-agent select", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Default agent"));
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    expect(opencodeOption).toHaveAttribute("aria-disabled", "true");
  });

  it("clicking a grayed-out agent option does not call update", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Default agent"));
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    await user.click(opencodeOption);
    expect(mockUpdate).not.toHaveBeenCalledWith({ defaultAgentId: "opencode" });
  });

  it("Back button calls onClose", () => {
    const onClose = vi.fn();
    renderSettings(onClose);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape key calls onClose", () => {
    const onClose = vi.fn();
    renderSettings(onClose);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SettingsScreen — default launch options", () => {
  it("shows a transient saved indicator after changing a launch option", async () => {
    renderSettings();

    expect(screen.queryByText("Saved")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Extra arguments"), { target: { value: "--verbose" } });

    expect(mockUpdate).toHaveBeenCalledWith({ defaultLaunchOptions: { extraArgs: "--verbose" } });
    expect(screen.getByText("Saved")).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByText("Saved")).not.toBeInTheDocument(), { timeout: 2000 });
  });

  it("restarts the saved timer on a second change instead of hiding on the first change's schedule", async () => {
    vi.useFakeTimers();
    try {
      renderSettings();

      fireEvent.change(screen.getByLabelText("Extra arguments"), { target: { value: "--verbose" } });
      expect(screen.getByText("Saved")).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1000));
      fireEvent.change(screen.getByLabelText("Extra arguments"), { target: { value: "--verbose --debug" } });

      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByText("Saved")).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(500));
      expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SettingsScreen — general tab scope grouping", () => {
  it("labels the Appearance and Launch Options sections as machine-local", () => {
    renderSettings();
    expect(screen.getAllByText("This machine")).toHaveLength(2);
  });

  it("labels the Workspace Defaults section as synced", () => {
    renderSettings();
    expect(screen.getByText("Synced")).toBeInTheDocument();
  });

  it("labels the Connection section as connection-scoped", () => {
    renderSettings();
    expect(screen.getByText("Connection")).toBeInTheDocument();
  });
});

describe("SettingsScreen — backend URL", () => {
  it("shows the current backend URL in the input", () => {
    mockBackendState.url = "http://myserver:4000";
    renderSettings();
    expect(screen.getByRole("textbox", { name: "Backend URL" })).toHaveValue("http://myserver:4000");
  });

  it("Save button is disabled when draft matches current URL", () => {
    renderSettings();
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("clicking Save calls setUrl with the new URL", () => {
    renderSettings();
    fireEvent.change(screen.getByRole("textbox", { name: "Backend URL" }), {
      target: { value: "http://newserver:9000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockBackendState.setUrl).toHaveBeenCalledWith("http://newserver:9000");
  });
});

describe("SettingsScreen — connection status", () => {
  it("shows Disconnected when offline", () => {
    mockBackendState.online = false;
    renderSettings();
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
  });

  it("shows Connected when online", () => {
    mockBackendState.online = true;
    renderSettings();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });
});

describe("SettingsScreen notifications tab", () => {
  async function openNotificationsTab() {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: /notifications/i }));
    return user;
  }

  it("clicking System notification checkbox calls update with system toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("System notification"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ system: false }),
    });
  });

  it("clicking Enable notifications calls update with enabled toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Enable notifications"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ enabled: false }),
    });
  });

  it("clicking Agent is blocked calls update with onBlocked toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Agent is blocked"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ onBlocked: false }),
    });
  });

  it("clicking Agent finishes calls update with onDone toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Agent finishes (done)"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ onDone: false }),
    });
  });

  it("clicking In-app toast calls update with toast toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("In-app toast"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ toast: false }),
    });
  });

  it("clicking Only when window unfocused calls update with systemOnlyWhenUnfocused toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Only when window unfocused"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ systemOnlyWhenUnfocused: false }),
    });
  });

  it("clicking Play sound calls update with sound toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Play sound"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ sound: true }),
    });
  });

  it("child toggles are disabled when enabled is false, master toggle is not", async () => {
    vi.mocked(useSettings).mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      notifications: {
        enabled: false,
        onBlocked: true,
        onDone: true,
        toast: true,
        system: true,
        systemOnlyWhenUnfocused: true,
        sound: false,
      },
      loaded: true,
      load: vi.fn(),
      update: mockUpdate,
    } as ReturnType<typeof useSettings>);
    await openNotificationsTab();
    expect(screen.getByLabelText("Agent is blocked")).toBeDisabled();
    expect(screen.getByLabelText("Enable notifications")).not.toBeDisabled();
  });

  it("only-when-unfocused is disabled when system is off, toast is not", async () => {
    vi.mocked(useSettings).mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      notifications: {
        enabled: true,
        onBlocked: true,
        onDone: true,
        toast: true,
        system: false,
        systemOnlyWhenUnfocused: true,
        sound: false,
      },
      loaded: true,
      load: vi.fn(),
      update: mockUpdate,
    } as ReturnType<typeof useSettings>);
    await openNotificationsTab();
    expect(screen.getByLabelText("Only when window unfocused")).toBeDisabled();
    expect(screen.getByLabelText("In-app toast")).not.toBeDisabled();
  });
});

describe("SettingsScreen — tabs", () => {
  it("shows General controls by default and switches to Machines", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    const user = userEvent.setup();
    renderSettings();

    expect(screen.getByLabelText("Backend URL")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Machines" }));
    expect(await screen.findByText("This machine")).toBeInTheDocument();
  });

  it("switches to the Usage tab", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "read_local_usage") return Promise.resolve({ days: [], files: [] });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: "Usage" }));
    expect(await screen.findByText("No usage in this window.")).toBeInTheDocument();
  });

  it("switches to the About tab and shows the changelog panel", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: "About" }));
    expect(await screen.findByText("Current version")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "3.1.4" })).toBeInTheDocument();
  });

  it("renders the About tab immediately when mounted with activeTab=\"about\"", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    renderSettings(vi.fn(), "about");

    expect(await screen.findByText("Current version")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "3.1.4" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "About" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("SettingsScreen — SSH Hosts tab", () => {
  it("renders the SshHostsTab organism when the sshHosts tab is active", () => {
    setupSettings(14);
    renderSettings(vi.fn(), "sshHosts");
    expect(screen.getByText("No remote hosts registered yet.")).toBeInTheDocument();
  });
});
