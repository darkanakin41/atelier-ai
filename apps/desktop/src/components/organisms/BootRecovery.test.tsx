import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const mockReveal = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: mockReveal }));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { BootRecovery } from "./BootRecovery";

beforeEach(() => {
  invoke.mockReset();
  mockReveal.mockReset().mockResolvedValue(undefined);
  toastError.mockReset();
});

describe("BootRecovery", () => {
  it("names the failure and focuses the heading", () => {
    invoke.mockResolvedValue({ config_dir: "/home/me/.config/atelier" });
    render(<BootRecovery error="disk is read-only" onRetry={vi.fn()} />);
    const heading = screen.getByRole("heading", { name: /couldn't load your workspaces/i });
    expect(heading).toHaveFocus();
    expect(screen.getByText("disk is read-only")).toBeInTheDocument();
  });

  it("calls onRetry", async () => {
    invoke.mockResolvedValue({ config_dir: null });
    const onRetry = vi.fn();
    render(<BootRecovery error="boom" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("opens the resolved config folder", async () => {
    invoke.mockResolvedValue({ config_dir: "/home/me/.config/atelier" });
    render(<BootRecovery error="boom" onRetry={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Open config folder" });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    expect(mockReveal).toHaveBeenCalledWith("/home/me/.config/atelier");
  });

  it("disables Open config folder and explains when the path can't be resolved", async () => {
    invoke.mockResolvedValue({ config_dir: null });
    render(<BootRecovery error="boom" onRetry={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Open config folder" })).toBeDisabled();
  });
});
