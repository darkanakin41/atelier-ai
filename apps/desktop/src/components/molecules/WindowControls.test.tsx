import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";

const winApi = vi.hoisted(() => ({
  minimize: vi.fn(() => Promise.resolve()),
  toggleMaximize: vi.fn(() => Promise.resolve()),
  close: vi.fn(() => Promise.resolve()),
  isMaximized: vi.fn(() => Promise.resolve(false)),
  onResized: vi.fn((_handler: () => void) => Promise.resolve(() => {})),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: vi.fn(() => winApi),
}));

import { WindowControls } from "./WindowControls";

describe("WindowControls", () => {
  beforeEach(() => {
    winApi.minimize.mockClear();
    winApi.toggleMaximize.mockClear();
    winApi.close.mockClear();
    winApi.isMaximized.mockReset().mockResolvedValue(false);
    winApi.onResized.mockReset().mockImplementation(() => Promise.resolve(() => {}));
  });

  it("calls minimize() when the minimize button is clicked", async () => {
    renderWithTooltip(<WindowControls />);
    await userEvent.click(screen.getByRole("button", { name: "Minimize" }));
    expect(winApi.minimize).toHaveBeenCalledTimes(1);
  });

  it("calls toggleMaximize() when the maximize button is clicked", async () => {
    renderWithTooltip(<WindowControls />);
    await userEvent.click(screen.getByRole("button", { name: "Maximize" }));
    expect(winApi.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("calls close() when the close button is clicked", async () => {
    renderWithTooltip(<WindowControls />);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(winApi.close).toHaveBeenCalledTimes(1);
  });

  it("exposes the minimize, maximize, and close buttons by accessible name", async () => {
    renderWithTooltip(<WindowControls />);
    expect(await screen.findByRole("button", { name: "Minimize" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Maximize" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("shows Maximize initially, then Restore once isMaximized() resolves true", async () => {
    winApi.isMaximized.mockResolvedValue(true);
    renderWithTooltip(<WindowControls />);
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Maximize" })).not.toBeInTheDocument();
  });

  it("swaps to Restore when onResized reports the window became maximized", async () => {
    let resizedHandler: (() => void) | undefined;
    winApi.onResized.mockImplementation((handler: () => void) => {
      resizedHandler = handler;
      return Promise.resolve(() => {});
    });
    renderWithTooltip(<WindowControls />);
    expect(await screen.findByRole("button", { name: "Maximize" })).toBeInTheDocument();

    winApi.isMaximized.mockResolvedValue(true);
    await act(async () => {
      resizedHandler?.();
      await Promise.resolve();
    });
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
  });

  it("unlistens onResized on unmount", async () => {
    const unlisten = vi.fn();
    winApi.onResized.mockImplementation(() => Promise.resolve(unlisten));
    const { unmount } = renderWithTooltip(<WindowControls />);
    await act(async () => { await Promise.resolve(); });
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("unlistens onResized when unmounted before registration resolves", async () => {
    const unlisten = vi.fn();
    winApi.onResized.mockImplementation(() => Promise.resolve(unlisten));
    const { unmount } = renderWithTooltip(<WindowControls />);
    unmount();
    expect(unlisten).not.toHaveBeenCalled();
    await act(async () => { await Promise.resolve(); });
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("shows the tooltip content on keyboard focus and dismisses it on Escape", async () => {
    renderWithTooltip(<WindowControls />);
    const closeButton = screen.getByRole("button", { name: "Close" });

    closeButton.focus();
    expect(await screen.findByRole("tooltip", { name: "Close" })).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip", { name: "Close" })).not.toBeInTheDocument();
  });
});
