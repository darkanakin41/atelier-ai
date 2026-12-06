import { useState } from "react";
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act, within } from "@testing-library/react";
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

const mockOpenDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));

const { mockPermissionGranted, mockRequestPermission, mockSendNotification } = vi.hoisted(() => ({
  mockPermissionGranted: vi.fn(async () => true),
  mockRequestPermission: vi.fn(async () => "granted"),
  mockSendNotification: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-notification", () => ({
  isPermissionGranted: mockPermissionGranted,
  requestPermission: mockRequestPermission,
  sendNotification: mockSendNotification,
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }));

const { mockSettingsState } = vi.hoisted(() => ({ mockSettingsState: vi.fn() }));

vi.mock("@/store/settings", () => {
  // ChangelogPanel (rendered for real by the About tab) reads
  // useSettings.getState().lastSeenVersion directly rather than via the
  // hook — proxy it to whatever setupSettings() last configured, same as the
  // real store's getState() would. Selector callers (SshHostDialog) get the
  // selected slice, like the real hook.
  const useSettings = (selector?: (s: unknown) => unknown) =>
    selector ? selector(mockSettingsState()) : mockSettingsState();
  return { useSettings: Object.assign(useSettings, { getState: () => mockSettingsState() }) };
});

const { mockChangelogEntries } = vi.hoisted(() => ({ mockChangelogEntries: [] as unknown[] }));

vi.mock("@/lib/changelog", async () => {
  const actual = await vi.importActual<typeof import("@/lib/changelogParser")>("@/lib/changelogParser");
  return {
    get CHANGELOG_ENTRIES() {
      return mockChangelogEntries;
    },
    compareVersions: actual.compareVersions,
    deriveProjectUrl: actual.deriveProjectUrl,
  };
});

const { useSettings } = await import("@/store/settings");
import { SettingsScreen } from "./SettingsScreen";
import { useAgentAvailability } from "@/store/agentAvailability";
import { SETTINGS_TABS } from "@/lib/settingsTabs";

function renderSettings(onClose: () => void = vi.fn(), initialTab = "general") {
  function Harness() {
    const [tab, setTab] = useState(initialTab);
    return <SettingsScreen onClose={onClose} activeTab={tab} onTabChange={setTab} />;
  }
  return render(<Harness />);
}

function setupSettings(
  terminalFontSize: number,
  terminalTheme = "atelier-dark",
  telemetryEnabled = false,
  previewBrowserPath: string | undefined = undefined,
  lastSeenVersion: string | undefined = undefined,
  screenReaderMode = false,
  billingPlan: "subscription" | "apiCredits" = "apiCredits",
  overrides: Record<string, unknown> = {},
) {
  mockSettingsState.mockReturnValue({
    defaultAgentId: "claude",
    terminalFontSize,
    uiScale: 100,
    terminalTheme,
    terminalScrollback: 10_000,
    copyOnSelect: false,
    systemDarkTheme: "gruvbox-dark",
    screenReaderMode,
    notifications: {
      enabled: true,
      onBlocked: true,
      onDone: true,
      onExited: true,
      toast: true,
      system: true,
      systemOnlyWhenUnfocused: true,
      sound: false,
    },
    telemetryEnabled,
    previewBrowserPath,
    lastSeenVersion,
    billingPlan,
    usageBudgetUsd: 0,
    loaded: true,
    load: vi.fn(),
    update: mockUpdate,
    ...overrides,
  } as ReturnType<typeof useSettings>);
}

beforeEach(() => {
  mockUpdate.mockReset();
  toastError.mockReset();
  // Reset first, then give every unmocked command a safe default: individual
  // tests still override specific commands via mockImplementation, but a
  // command a test doesn't care about (e.g. AboutDiagnostics' own fetch,
  // #396) must not leave `invoke` returning `undefined`, which breaks the
  // `.then()` any real caller assumes it can chain.
  invoke.mockReset().mockResolvedValue(null);
  mockOpenDialog.mockReset();
  mockPermissionGranted.mockReset().mockResolvedValue(true);
  mockRequestPermission.mockReset().mockResolvedValue("granted");
  mockSendNotification.mockReset();
  setupSettings(14);
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("SettingsScreen — existing settings", () => {
  it("renders the settings title", () => {
    renderSettings();
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
  });

  it("renders the title with the shared page-title class", () => {
    renderSettings();
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toHaveClass("text-xl", "font-semibold");
  });

  it("renders the eyebrow above the title and keeps the search action", () => {
    renderSettings();
    const heading = screen.getByRole("heading", { level: 1, name: "Settings" });
    expect(heading.previousElementSibling).toHaveTextContent("Settings");
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveAttribute("id", "settings-search");
  });

  it("shows the current font size", () => {
    setupSettings(16);
    renderSettings();
    expect(screen.getByDisplayValue("16")).toBeInTheDocument();
  });

  it("renders the theme selector bound to the current theme", () => {
    setupSettings(14, "tokyo-night");
    renderSettings();
    expect(screen.getByText("Theme")).toBeInTheDocument();
    expect(screen.getByText("Tokyo Night")).toBeInTheDocument();
  });

  it("hides the dark-theme picker unless System is selected", () => {
    setupSettings(14, "tokyo-night");
    renderSettings();
    expect(screen.queryByLabelText("Dark theme")).not.toBeInTheDocument();
  });

  it("shows the System choice and its dark-theme picker bound to systemDarkTheme", () => {
    setupSettings(14, "system");
    renderSettings();
    expect(screen.getByLabelText("Theme")).toHaveTextContent("System");
    expect(screen.getByLabelText("Dark theme")).toHaveTextContent("Gruvbox Dark");
  });

  it("reflects settings.screenReaderMode", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true);
    renderSettings();
    expect(screen.getByLabelText("Terminal screen-reader output")).toBeChecked();
  });

  it("explains the screen reader toggle is terminal-only, not app-wide", () => {
    renderSettings();
    expect(
      screen.getByText("Optimizes terminal rendering for assistive tech. Doesn't affect the rest of the app."),
    ).toBeInTheDocument();
  });

  it("calls update when the screen reader mode toggle is clicked", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Terminal screen-reader output"));
    expect(mockUpdate).toHaveBeenCalledWith({ screenReaderMode: true });
  });

  it("calls update to turn screen reader mode back off when already enabled", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true);
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Terminal screen-reader output"));
    expect(mockUpdate).toHaveBeenCalledWith({ screenReaderMode: false });
  });

  it("shows the current scrollback and updates it from the select", async () => {
    const user = userEvent.setup();
    renderSettings();
    const trigger = screen.getByLabelText("Scrollback");
    expect(trigger).toHaveTextContent("10,000 lines");

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "50,000 lines" }));

    expect(mockUpdate).toHaveBeenCalledWith({ terminalScrollback: 50_000 });
  });

  it("toggles copy on select", async () => {
    const user = userEvent.setup();
    renderSettings();
    const toggle = screen.getByLabelText("Copy on select");
    expect(toggle).not.toBeChecked();

    await user.click(toggle);

    expect(mockUpdate).toHaveBeenCalledWith({ copyOnSelect: true });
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

  it("does not commit a typed font size until blur", () => {
    setupSettings(14);
    renderSettings();
    const input = screen.getByLabelText("Terminal font size");
    fireEvent.change(input, { target: { value: "1" } });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(input).toHaveValue(1);
    fireEvent.change(input, { target: { value: "18" } });
    fireEvent.blur(input);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 18 });
  });

  it("commits a typed font size on Enter", () => {
    setupSettings(14);
    renderSettings();
    const input = screen.getByLabelText("Terminal font size");
    fireEvent.change(input, { target: { value: "16" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 16 });
  });

  it("clamps a committed font size above the maximum", () => {
    setupSettings(14);
    renderSettings();
    const input = screen.getByLabelText("Terminal font size");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 20 });
  });

  it("clamps a committed font size below the minimum", () => {
    setupSettings(14);
    renderSettings();
    const input = screen.getByLabelText("Terminal font size");
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.blur(input);
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 10 });
  });

  it("reverts an emptied font size on blur without updating", () => {
    setupSettings(14);
    renderSettings();
    const input = screen.getByLabelText("Terminal font size");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(input).toHaveValue(14);
  });

  it("reset-to-default font size button is disabled at the default (14)", () => {
    setupSettings(14);
    renderSettings();
    expect(screen.getByRole("button", { name: "Reset to default font size" })).toBeDisabled();
  });

  it("reset-to-default font size button is enabled away from the default", () => {
    setupSettings(18);
    renderSettings();
    expect(screen.getByRole("button", { name: "Reset to default font size" })).not.toBeDisabled();
  });

  it("clicking reset calls update with the default font size", async () => {
    setupSettings(18);
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset to default font size" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 14 });
  });

  it("renders a live sample of terminal-styled text at the current font size", () => {
    setupSettings(18);
    renderSettings();
    const sample = screen.getByText("$ atelier run --agent claude");
    expect(sample).toHaveStyle({ fontSize: "18px" });
  });

  it("renders the UI scale control at the persisted value", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false, "apiCredits", { uiScale: 120 });
    renderSettings();
    expect((screen.getByLabelText("UI scale") as HTMLInputElement).value).toBe("120");
  });

  it("persists a new UI scale when the slider moves", () => {
    setupSettings(14);
    renderSettings();
    fireEvent.change(screen.getByLabelText("UI scale"), { target: { value: "115" } });
    expect(mockUpdate).toHaveBeenCalledWith({ uiScale: 115 });
  });

  it("resets the UI scale to 100", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false, "apiCredits", { uiScale: 120 });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset to default UI scale" }));
    expect(mockUpdate).toHaveBeenCalledWith({ uiScale: 100 });
  });

  it("disables the UI scale reset at 100", () => {
    setupSettings(14);
    renderSettings();
    expect(screen.getByRole("button", { name: "Reset to default UI scale" })).toBeDisabled();
  });

  it("grays out an agent whose binary isn't installed in the default-agent select", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Agent for new workspaces"));
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    expect(opencodeOption).toHaveAttribute("aria-disabled", "true");
  });

  it("clicking a grayed-out agent option does not call update", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByLabelText("Agent for new workspaces"));
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    await user.click(opencodeOption);
    expect(mockUpdate).not.toHaveBeenCalledWith({ defaultAgentId: "opencode" });
  });

  it("shows helper text explaining the default agent applies only to new workspaces", () => {
    renderSettings();
    expect(
      screen.getByText("Existing workspaces keep the agent they were created with."),
    ).toBeInTheDocument();
  });

  it("shows helper text explaining the default launch options", () => {
    renderSettings();
    expect(
      screen.getByText("Used when a workspace has no launch defaults of its own."),
    ).toBeInTheDocument();
  });

  it("shows 'Changes apply immediately.' under the header", () => {
    renderSettings();
    expect(screen.getByText("Changes apply immediately.")).toBeInTheDocument();
  });

  it("Back button calls onClose", () => {
    const onClose = vi.fn();
    renderSettings(onClose);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape key calls onClose", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape key inside a text field does not call onClose", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose);
    const extraArgs = screen.getByLabelText("Extra arguments");
    extraArgs.focus();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renders inline as a main view rather than a modal dialog (#528)", () => {
    renderSettings();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("moves focus onto the Settings heading on open, not into the search box", () => {
    renderSettings();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Settings" }));
  });

  it("does not steal focus back after closing, so the caller's own refocus (e.g. back to the terminal) sticks", async () => {
    const externalTarget = document.createElement("button");
    document.body.appendChild(externalTarget);
    // Mirrors App.tsx's onClose: it refocuses the terminal synchronously,
    // in the same handler that closes Settings.
    renderSettings(() => externalTarget.focus());
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(document.activeElement).toBe(externalTarget);
    externalTarget.remove();
  });
});

describe("SettingsScreen — default launch options", () => {
  it("does not show a saved checkmark when a launch option changes", () => {
    renderSettings();

    fireEvent.change(screen.getByLabelText("Extra arguments"), { target: { value: "--verbose" } });

    expect(mockUpdate).toHaveBeenCalledWith({ defaultLaunchOptions: { extraArgs: "--verbose" } });
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });
});

describe("SettingsScreen — general tab scope grouping", () => {
  it("labels the Appearance, Terminal, Preview, Launch Options, and Privacy sections as machine-local", () => {
    renderSettings();
    expect(screen.getAllByText("This machine")).toHaveLength(5);
  });

  it("labels the Workspace Defaults and Usage sections as applying to all machines", () => {
    renderSettings();
    expect(screen.getAllByText("All machines")).toHaveLength(2);
  });

  it("explains each machine-local scope in a title attribute", () => {
    renderSettings();
    expect(screen.getAllByText("This machine")[0]).toHaveAttribute("title", "Saved on this machine only.");
  });

  it("explains the all-machines scope in a title attribute", () => {
    renderSettings();
    expect(screen.getAllByText("All machines")[0]).toHaveAttribute("title", "Kept for every machine you use.");
  });
});

describe("SettingsScreen — modified settings reset", () => {
  it("marks no setting as modified when everything is at its default", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true);
    renderSettings();
    expect(screen.queryByText("modified")).not.toBeInTheDocument();
  });

  it("marks a non-default theme as modified and resets it to the default", async () => {
    setupSettings(14, "tokyo-night", false, undefined, undefined, true);
    const user = userEvent.setup();
    renderSettings();
    expect(screen.getByText("modified")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset Theme" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalTheme: "atelier-dark" });
  });

  it("does not offer a Theme reset while the theme is the default", () => {
    renderSettings();
    expect(screen.queryByRole("button", { name: "Reset Theme" })).not.toBeInTheDocument();
  });

  it("resets the System dark theme to the default", async () => {
    setupSettings(14, "system");
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset Dark theme" }));
    expect(mockUpdate).toHaveBeenCalledWith({ systemDarkTheme: "atelier-dark" });
  });

  it("marks screen-reader output modified when it is off and resets it on", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false);
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset Terminal screen-reader output" }));
    expect(mockUpdate).toHaveBeenCalledWith({ screenReaderMode: true });
  });

  it("does not offer a screen-reader reset while it is on by default", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true);
    renderSettings();
    expect(screen.queryByRole("button", { name: "Reset Terminal screen-reader output" })).not.toBeInTheDocument();
  });

  it("marks copy on select modified only when on, and resets it off", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true, "apiCredits", { copyOnSelect: true });
    const user = userEvent.setup();
    renderSettings();

    expect(screen.getByRole("button", { name: "Reset Copy on select" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reset Copy on select" }));
    expect(mockUpdate).toHaveBeenCalledWith({ copyOnSelect: false });
  });

  it("does not offer a copy-on-select reset at its default", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, true);
    renderSettings();
    expect(screen.queryByRole("button", { name: "Reset Copy on select" })).not.toBeInTheDocument();
  });

  it("resets the notifications master toggle when it is off", async () => {
    mockSettingsState.mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      usageBudgetUsd: 0,
      terminalTheme: "atelier-dark",
      notifications: {
        enabled: false,
        onBlocked: true,
        onDone: true,
        onExited: true,
        toast: true,
        system: true,
        systemOnlyWhenUnfocused: true,
        sound: false,
      },
      loaded: true,
      load: vi.fn(),
      update: mockUpdate,
    } as ReturnType<typeof useSettings>);
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: /notifications/i }));
    await user.click(screen.getByRole("button", { name: "Reset Enable notifications" }));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ enabled: true }),
    });
  });

  it("does not offer a notifications reset while notifications are on by default", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: /notifications/i }));
    expect(screen.queryByRole("button", { name: "Reset Enable notifications" })).not.toBeInTheDocument();
  });
});

describe("SettingsScreen — billing plan toggle", () => {
  it("reflects settings.billingPlan", () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false, "subscription");
    renderSettings();
    expect(screen.getByRole("button", { name: "Subscription" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "API credits" })).toHaveAttribute("aria-pressed", "false");
  });

  it("defaults to apiCredits", () => {
    renderSettings();
    expect(screen.getByRole("button", { name: "API credits" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clicking Subscription calls update with billingPlan set to subscription", async () => {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Subscription" }));
    expect(mockUpdate).toHaveBeenCalledWith({ billingPlan: "subscription" });
  });

  it("clicking API credits calls update with billingPlan set to apiCredits", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false, "subscription");
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "API credits" }));
    expect(mockUpdate).toHaveBeenCalledWith({ billingPlan: "apiCredits" });
  });
});

describe("SettingsScreen — monthly usage budget", () => {
  it("shows 0 when no budget is set", () => {
    renderSettings();
    expect(screen.getByLabelText("Monthly usage budget")).toHaveValue(0);
  });

  it("describes the input with the helper text", () => {
    renderSettings();
    const input = screen.getByLabelText("Monthly usage budget");
    expect(input).toHaveAttribute("aria-describedby", "settings-usage-budget-helper");
    expect(document.getElementById("settings-usage-budget-helper")).toHaveTextContent(
      "0 disables the budget meter. The meter compares this month’s estimated API cost.",
    );
  });

  it("updates usageBudgetUsd as the number changes", () => {
    renderSettings();
    fireEvent.change(screen.getByLabelText("Monthly usage budget"), { target: { value: "25" } });
    expect(mockUpdate).toHaveBeenCalledWith({ usageBudgetUsd: 25 });
  });

  it("clamps negatives and non-numbers to 0", () => {
    renderSettings();
    const input = screen.getByLabelText("Monthly usage budget");
    fireEvent.change(input, { target: { value: "-10" } });
    expect(mockUpdate).toHaveBeenLastCalledWith({ usageBudgetUsd: 0 });
    fireEvent.change(input, { target: { value: "" } });
    expect(mockUpdate).toHaveBeenLastCalledWith({ usageBudgetUsd: 0 });
  });

  it("offers a reset when non-zero and clears the budget", async () => {
    setupSettings(14, "atelier-dark", false, undefined, undefined, false, "apiCredits", { usageBudgetUsd: 50 });
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset Monthly usage budget" }));
    expect(mockUpdate).toHaveBeenCalledWith({ usageBudgetUsd: 0 });
  });

  it("does not offer a reset at 0", () => {
    renderSettings();
    expect(screen.queryByRole("button", { name: "Reset Monthly usage budget" })).not.toBeInTheDocument();
  });
});

describe("SettingsScreen — preview browser path", () => {
  it("shows Auto-detected when no path is set", () => {
    renderSettings();
    expect(screen.getByText("Auto-detected")).toBeInTheDocument();
  });

  it("shows the saved path when set", () => {
    setupSettings(14, "atelier-dark", false, "C:\\custom\\msedge.exe");
    renderSettings();
    expect(screen.getByText("C:\\custom\\msedge.exe")).toBeInTheDocument();
  });

  it("calls update with the picked path after browsing", async () => {
    mockOpenDialog.mockResolvedValueOnce("C:\\picked\\msedge.exe");
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Browse…" }));
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({ previewBrowserPath: "C:\\picked\\msedge.exe" }),
    );
  });

  it("calls update with undefined when reset is clicked", async () => {
    setupSettings(14, "atelier-dark", false, "C:\\custom\\msedge.exe");
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("button", { name: "Reset to auto-detect" }));
    expect(mockUpdate).toHaveBeenCalledWith({ previewBrowserPath: undefined });
  });
});

describe("SettingsScreen telemetry toggle", () => {
  it("reflects settings.telemetryEnabled", () => {
    setupSettings(14, "atelier-dark", true);
    renderSettings();
    expect(screen.getByLabelText("Send crash & error reports to Sentry")).toBeChecked();
  });

  it("clicking calls update with telemetryEnabled toggled on", async () => {
    const user = userEvent.setup();
    setupSettings(14, "atelier-dark", false);
    renderSettings();
    await user.click(screen.getByLabelText("Send crash & error reports to Sentry"));
    expect(mockUpdate).toHaveBeenCalledWith({ telemetryEnabled: true });
  });

  it("clicking calls update with telemetryEnabled toggled off", async () => {
    const user = userEvent.setup();
    setupSettings(14, "atelier-dark", true);
    renderSettings();
    await user.click(screen.getByLabelText("Send crash & error reports to Sentry"));
    expect(mockUpdate).toHaveBeenCalledWith({ telemetryEnabled: false });
  });
});

describe("SettingsScreen notifications tab", () => {
  async function openNotificationsTab() {
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: /notifications/i }));
    return user;
  }

  it("groups the notifications sub-groups as fieldsets with a legend", async () => {
    await openNotificationsTab();
    expect(screen.getByRole("group", { name: "Notify me when" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Delivery" })).toBeInTheDocument();
  });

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
    await user.click(screen.getByLabelText("Agent finishes a task"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ onDone: false }),
    });
  });

  it("clicking Agent exits calls update with onExited toggled", async () => {
    const user = await openNotificationsTab();
    await user.click(screen.getByLabelText("Agent exits"));
    expect(mockUpdate).toHaveBeenCalledWith({
      notifications: expect.objectContaining({ onExited: false }),
    });
  });

  it("says the notification center is always on", async () => {
    await openNotificationsTab();
    expect(screen.getByText(/notification center always records/i)).toBeInTheDocument();
  });

  it("shows that OS notifications are allowed and sends a test notification", async () => {
    const user = await openNotificationsTab();
    expect(await screen.findByText("Allowed by your OS.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send test notification" }));
    await waitFor(() => expect(mockSendNotification).toHaveBeenCalledTimes(1));
  });

  it("shows an inline notice when the OS blocks notifications", async () => {
    mockPermissionGranted.mockResolvedValue(false);
    mockRequestPermission.mockResolvedValue("denied");
    const user = await openNotificationsTab();
    expect(await screen.findByText("Blocked by your OS.")).toBeInTheDocument();
    expect(screen.getByText(/Allow Atelier in your OS notification settings/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send test notification" }));
    await waitFor(() => expect(mockRequestPermission).toHaveBeenCalled());
    expect(mockSendNotification).not.toHaveBeenCalled();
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
    mockSettingsState.mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      usageBudgetUsd: 0,
      notifications: {
        enabled: false,
        onBlocked: true,
        onDone: true,
        onExited: true,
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
    mockSettingsState.mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      usageBudgetUsd: 0,
      notifications: {
        enabled: true,
        onBlocked: true,
        onDone: true,
        onExited: true,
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

    expect(screen.getByText("Terminal font size")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Machines" }));
    expect(await screen.findByText("This machine")).toBeInTheDocument();
  });

  it("falls back to the first tab when the persisted tab no longer exists (gitlab#346)", () => {
    renderSettings(vi.fn(), "usage");
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Terminal font size")).toBeInTheDocument();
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

  it("marks the current version as seen when the About tab is opened", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    setupSettings(14, "atelier-dark", false, undefined, "2.9.0");
    const user = userEvent.setup();
    renderSettings();
    await user.click(screen.getByRole("tab", { name: "About" }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ lastSeenVersion: "3.1.4" }));
  });

  it("does not mark a version seen before settings have finished loading, to avoid persisting defaults over the saved file", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    mockSettingsState.mockReturnValue({
      defaultAgentId: "claude",
      terminalFontSize: 14,
      usageBudgetUsd: 0,
      terminalTheme: "atelier-dark",
      notifications: {
        enabled: true,
        onBlocked: true,
        onDone: true,
        onExited: true,
        toast: true,
        system: true,
        systemOnlyWhenUnfocused: true,
        sound: false,
      },
      telemetryEnabled: false,
      previewBrowserPath: undefined,
      lastSeenVersion: undefined,
      loaded: false,
      load: vi.fn(),
      update: mockUpdate,
    } as ReturnType<typeof useSettings>);
    renderSettings(vi.fn(), "about");
    await screen.findByText("Current version");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("does not call update again once the current version is already marked seen", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    setupSettings(14, "atelier-dark", false, undefined, "3.1.4");
    renderSettings(vi.fn(), "about");
    await screen.findByText("Current version");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("does not mark a version seen while on a different tab", async () => {
    mockChangelogEntries.length = 0;
    mockChangelogEntries.push({
      version: "3.1.4",
      compareUrl: "https://example.com/3.1.4",
      date: "2026-07-01",
      body: "### Features\n\n* something new",
    });
    setupSettings(14, "atelier-dark", false, undefined, "2.9.0");
    renderSettings(vi.fn(), "general");
    expect(mockUpdate).not.toHaveBeenCalled();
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

describe("SettingsScreen — grouped tab list", () => {
  it("renders the General, System and About group labels above their tabs", () => {
    renderSettings();
    const tablist = screen.getByRole("tablist");
    const labels = Array.from(tablist.querySelectorAll("[data-settings-group]"));
    expect(labels.map((label) => label.textContent)).toEqual(["General", "System", "About"]);
    for (const label of labels) expect(label).toHaveClass("font-mono", "uppercase", "text-micro");
  });

  it("still renders a trigger for every tab, in the flat tab order", () => {
    renderSettings();
    for (const tab of SETTINGS_TABS) {
      expect(screen.getByRole("tab", { name: tab.label })).toBeInTheDocument();
    }
    const triggers = within(screen.getByRole("tablist")).getAllByRole("tab");
    expect(triggers.map((trigger) => trigger.textContent)).toEqual(SETTINGS_TABS.map((tab) => tab.label));
  });

  it("treats group labels as labels, not tab stops", () => {
    renderSettings();
    expect(within(screen.getByRole("tablist")).getAllByRole("tab")).toHaveLength(SETTINGS_TABS.length);
  });

  it("keeps the group labels out of the keyboard tab order", () => {
    renderSettings();
    const tablist = screen.getByRole("tablist");
    for (const label of tablist.querySelectorAll("[data-settings-group]")) {
      expect(label.tagName).not.toBe("BUTTON");
      expect(label).not.toHaveAttribute("tabindex");
    }
  });
});

describe("SettingsScreen — Machines tab", () => {
  it("Escape closes a nested dialog without closing Settings behind it (gitlab#367)", async () => {
    setupSettings(14);
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose, "machines");

    await user.click(await screen.findByRole("button", { name: "Add host" }));
    expect(screen.getByRole("dialog", { name: "Add host" })).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("dialog", { name: "Add host" })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("SettingsScreen — Escape with a nested Select open (gitlab#367)", () => {
  it("Escape closes an open Select without closing Settings behind it", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose);

    await user.click(screen.getByLabelText("Agent for new workspaces"));
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("SettingsScreen — Keyboard tab (#528)", () => {
  it("lists the shortcut registry with its key chords", () => {
    renderSettings(vi.fn(), "keyboard");
    expect(screen.getByRole("tab", { name: "Keyboard" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Command palette")).toBeInTheDocument();
    expect(screen.getByText("Workspace list (when focused)")).toBeInTheDocument();
  });

  it("hints that Change remaps a shortcut and Esc cancels", () => {
    renderSettings(vi.fn(), "keyboard");
    expect(screen.getByText("Use Change to remap a shortcut; Esc cancels.")).toBeInTheDocument();
  });
});

describe("SettingsScreen — search (#528)", () => {
  function search(text: string) {
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: text } });
  }

  it("filters to the sections matching the query, with no tab selected", () => {
    renderSettings();
    search("scrollback");
    expect(screen.getByLabelText("Scrollback")).toBeInTheDocument();
    expect(screen.queryByLabelText("Terminal font size")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "false");
  });

  it("shows sections from tabs other than the active one", () => {
    renderSettings();
    search("play sound");
    expect(screen.getByLabelText("Play sound")).toBeInTheDocument();
    expect(screen.queryByLabelText("Scrollback")).not.toBeInTheDocument();
  });

  it("lists only the matching shortcuts when the query names a shortcut", () => {
    renderSettings();
    search("command palette");
    expect(screen.getByText("Command palette")).toBeInTheDocument();
    expect(screen.queryByText("Fuzzy file open")).not.toBeInTheDocument();
  });

  it("says so when nothing matches", () => {
    renderSettings();
    search("zzzz-nothing");
    expect(screen.getByText("No settings match \u201czzzz-nothing\u201d.")).toBeInTheDocument();
  });

  it("restores the active tab once the query is cleared", () => {
    renderSettings();
    search("scrollback");
    search("");
    expect(screen.getByLabelText("Terminal font size")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");
  });

  it("Tab from the search box keeps the query and the results", async () => {
    const user = userEvent.setup();
    renderSettings();
    const box = screen.getByRole("searchbox", { name: "Search settings" });
    search("scrollback");
    box.focus();
    await user.tab();
    expect(box).toHaveValue("scrollback");
    expect(screen.getByLabelText("Scrollback")).toBeInTheDocument();
    expect(screen.queryByLabelText("Terminal font size")).not.toBeInTheDocument();
  });

  it("Escape in the empty search box leaves Settings", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose);
    screen.getByRole("searchbox", { name: "Search settings" }).focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Escape in the search box clears the query without leaving Settings", async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderSettings(onClose);
    const box = screen.getByRole("searchbox", { name: "Search settings" });
    search("scrollback");
    box.focus();
    await user.keyboard("{Escape}");
    expect(box).toHaveValue("");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("picking a tab while searching clears the query and switches to it", async () => {
    const user = userEvent.setup();
    renderSettings();
    search("scrollback");
    await user.click(screen.getByRole("tab", { name: "Notifications" }));
    expect(screen.getByRole("searchbox", { name: "Search settings" })).toHaveValue("");
    expect(screen.getByRole("tab", { name: "Notifications" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("SettingsScreen — every section is findable by one of its visible labels (#528)", () => {
  beforeEach(() => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      if (cmd === "list_local_accounts" || cmd === "list_remote_accounts") return Promise.resolve([]);
      return Promise.resolve(null);
    });
  });

  it.each([
    ["appearance", "Terminal screen-reader output"],
    ["terminal", "Copy on select"],
    ["workspace-defaults", "Agent for new workspaces"],
    ["browser", "Browser executable"],
    ["launch-options", "Extra arguments"],
    ["usage", "Billing"],
    ["privacy", "Send crash & error reports to Sentry"],
    ["machines", "Import from SSH config"],
    ["notifications", "Only when window unfocused"],
    ["keyboard", "Fuzzy file open"],
    ["about", "Diagnostics"],
  ])("%s: searching %j shows it", async (_section, label) => {
    renderSettings();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), { target: { value: label } });
    expect((await screen.findAllByText(label)).length).toBeGreaterThan(0);
  });
});
