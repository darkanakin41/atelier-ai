import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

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

const { useSettings } = await import("@/store/settings");
import { SettingsModal } from "./SettingsModal";

function setupSettings(terminalFontSize: number) {
  vi.mocked(useSettings).mockReturnValue({
    defaultAgentId: "claude",
    terminalFontSize,
    loaded: true,
    load: vi.fn(),
    update: mockUpdate,
  } as ReturnType<typeof useSettings>);
}

beforeEach(() => {
  mockUpdate.mockReset();
  mockBackendState.url = "http://localhost:3000";
  mockBackendState.online = false;
  mockBackendState.setUrl.mockReset();
  setupSettings(14);
});

describe("SettingsModal — existing settings", () => {
  it("renders the settings title when open", () => {
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByText("Settings")).toBeInTheDocument();
  });

  it("renders nothing meaningful when closed", () => {
    render(<SettingsModal open={false} onClose={vi.fn()} />);
    expect(screen.queryByText("Settings")).not.toBeInTheDocument();
  });

  it("shows the current font size", () => {
    setupSettings(16);
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByText("16")).toBeInTheDocument();
  });

  it("decrease button is disabled at the minimum (10)", () => {
    setupSettings(10);
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Decrease font size" })).toBeDisabled();
  });

  it("decrease button is enabled above the minimum", () => {
    setupSettings(11);
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Decrease font size" })).not.toBeDisabled();
  });

  it("increase button is disabled at the maximum (20)", () => {
    setupSettings(20);
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Increase font size" })).toBeDisabled();
  });

  it("increase button is enabled below the maximum", () => {
    setupSettings(19);
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Increase font size" })).not.toBeDisabled();
  });

  it("clicking decrease calls update with fontSize - 1", () => {
    setupSettings(14);
    render(<SettingsModal open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Decrease font size" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 13 });
  });

  it("clicking increase calls update with fontSize + 1", () => {
    setupSettings(14);
    render(<SettingsModal open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Increase font size" }));
    expect(mockUpdate).toHaveBeenCalledWith({ terminalFontSize: 15 });
  });

  it("Done button calls onClose", () => {
    const onClose = vi.fn();
    render(<SettingsModal open onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: /done/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("SettingsModal — backend URL", () => {
  it("shows the current backend URL in the input", () => {
    mockBackendState.url = "http://myserver:4000";
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("textbox", { name: "Backend URL" })).toHaveValue("http://myserver:4000");
  });

  it("Save button is disabled when draft matches current URL", () => {
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: /save/i })).toBeDisabled();
  });

  it("Save button is enabled after editing the URL", () => {
    render(<SettingsModal open onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Backend URL" }), {
      target: { value: "http://newserver:9000" },
    });
    expect(screen.getByRole("button", { name: /save/i })).not.toBeDisabled();
  });

  it("clicking Save calls setUrl with the new URL", () => {
    render(<SettingsModal open onClose={vi.fn()} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Backend URL" }), {
      target: { value: "http://newserver:9000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockBackendState.setUrl).toHaveBeenCalledWith("http://newserver:9000");
  });
});

describe("SettingsModal — tabs", () => {
  it("shows General controls by default and switches to Machines", async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === "read_ssh_hosts") return Promise.resolve([]);
      if (cmd === "read_local_claude_account")
        return Promise.resolve({ status: "not_logged_in", email: null, organizationName: null, displayName: null });
      return Promise.resolve(null);
    });
    const user = userEvent.setup();
    render(<SettingsModal open onClose={vi.fn()} />);

    expect(screen.getByLabelText("Backend URL")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Machines" }));
    expect(await screen.findByText("This machine")).toBeInTheDocument();
  });
});

describe("SettingsModal — connection status", () => {
  it("shows Disconnected when offline", () => {
    mockBackendState.online = false;
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByText("Disconnected")).toBeInTheDocument();
  });

  it("shows Connected when online", () => {
    mockBackendState.online = true;
    render(<SettingsModal open onClose={vi.fn()} />);
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });
});
