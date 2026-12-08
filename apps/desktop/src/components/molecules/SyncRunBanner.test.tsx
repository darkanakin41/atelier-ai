import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SyncRunBanner } from "./SyncRunBanner";

const BASE = {
  machineName: "forge",
  profileName: "Workstation",
  current: 1,
  total: 2,
  failed: 0,
  startedAt: Date.now(),
  canCancel: true,
  onCancelRemaining: vi.fn(),
  onDismiss: vi.fn(),
};

describe("SyncRunBanner", () => {
  it("shows progress and cancels the remaining steps", async () => {
    const onCancelRemaining = vi.fn();
    render(<SyncRunBanner {...BASE} state="running" onCancelRemaining={onCancelRemaining} />);
    expect(screen.getByRole("status")).toHaveTextContent("Syncing forge");
    expect(screen.getByRole("status")).toHaveTextContent("1 of 2");
    expect(screen.getByRole("progressbar", { name: "Sync progress on forge" })).toHaveAttribute("aria-valuenow", "0");
    await userEvent.click(screen.getByRole("button", { name: "Cancel remaining" }));
    expect(onCancelRemaining).toHaveBeenCalled();
  });

  it("hides Cancel remaining on the last step", () => {
    render(<SyncRunBanner {...BASE} state="running" current={2} canCancel={false} />);
    expect(screen.queryByRole("button", { name: "Cancel remaining" })).not.toBeInTheDocument();
  });

  it("reports failures as an alert and success as a status, both dismissable", async () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<SyncRunBanner {...BASE} state="failed" current={2} failed={1} onDismiss={onDismiss} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Sync finished with 1 failure. 1 of 2 done.");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalled();
    rerender(<SyncRunBanner {...BASE} state="done" current={2} />);
    expect(screen.getByRole("status")).toHaveTextContent("Sync finished. forge now matches Workstation");
  });
});
