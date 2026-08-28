import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { mockRevealItemInDir } = vi.hoisted(() => ({ mockRevealItemInDir: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: mockRevealItemInDir }));

const { mockWriteText } = vi.hoisted(() => ({ mockWriteText: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));

const { mockToastSuccess, mockToastError } = vi.hoisted(() => ({
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));

import { AboutDiagnostics } from "./AboutDiagnostics";

const DIAGNOSTICS = {
  version: "1.2.3",
  commit_hash: "abc1234",
  os: "Windows",
  os_version: "11",
  arch: "x86_64",
  config_dir: "C:\\Users\\me\\AppData\\Roaming\\atelier",
};

beforeEach(() => {
  mockInvoke.mockReset().mockResolvedValue(DIAGNOSTICS);
  mockRevealItemInDir.mockReset().mockResolvedValue(undefined);
  mockWriteText.mockReset().mockResolvedValue(undefined);
  mockToastSuccess.mockReset();
  mockToastError.mockReset();
});

describe("AboutDiagnostics", () => {
  it("shows a loading state before diagnostics resolve", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<AboutDiagnostics />);
    expect(screen.getByText("Loading diagnostics…")).toBeInTheDocument();
  });

  it("renders version, commit hash, and OS once loaded", async () => {
    render(<AboutDiagnostics />);
    await waitFor(() => expect(screen.getByText("1.2.3 (abc1234)")).toBeInTheDocument());
    expect(screen.getByText("Windows 11 (x86_64)")).toBeInTheDocument();
  });

  it("reveals the config folder when the button is clicked", async () => {
    render(<AboutDiagnostics />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Open config folder" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Open config folder" }));
    expect(mockRevealItemInDir).toHaveBeenCalledWith("C:\\Users\\me\\AppData\\Roaming\\atelier");
  });

  it("shows an error toast when the config folder can't be resolved", async () => {
    mockInvoke.mockResolvedValue({ ...DIAGNOSTICS, config_dir: null });
    render(<AboutDiagnostics />);
    await waitFor(() => expect(screen.getByText("1.2.3 (abc1234)")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Open config folder" })).toBeDisabled();
  });

  it("copies the formatted diagnostics block to the clipboard", async () => {
    render(<AboutDiagnostics />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    expect(mockWriteText).toHaveBeenCalledWith(
      "Atelier 1.2.3 (abc1234)\nOS: Windows 11 (x86_64)\nConfig: C:\\Users\\me\\AppData\\Roaming\\atelier",
    );
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith("Diagnostics copied"));
  });

  it("disables both buttons while diagnostics are still loading", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<AboutDiagnostics />);
    expect(screen.getByRole("button", { name: "Open config folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBeDisabled();
  });

  it("shows a distinct failure message when fetching diagnostics fails, instead of loading forever", async () => {
    mockInvoke.mockRejectedValue(new Error("boom"));
    render(<AboutDiagnostics />);
    await waitFor(() => expect(screen.getByText("Couldn't load diagnostics.")).toBeInTheDocument());
    expect(screen.queryByText("Loading diagnostics…")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBeDisabled();
  });
});
