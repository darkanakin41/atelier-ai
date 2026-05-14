import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }));

vi.mock("@/store/settings", () => ({
  useSettings: vi.fn(),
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
  setupSettings(14);
});

describe("SettingsModal", () => {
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
