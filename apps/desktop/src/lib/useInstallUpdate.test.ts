import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { UpdateStatus } from "@/store/updates";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  openUrl: vi.fn(),
  install: vi.fn(),
  flushPendingWrites: vi.fn(),
  hasRunningAgents: vi.fn(),
  status: { kind: "idle" } as UpdateStatus,
}));
vi.mock("@/lib/useConfirm", () => ({ useConfirm: () => ({ confirm: mocks.confirm, confirmDialogJsx: null }) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mocks.openUrl }));
vi.mock("@/lib/runningAgents", () => ({ hasRunningAgents: mocks.hasRunningAgents }));
vi.mock("@/store/updates", () => ({
  useUpdates: { getState: () => ({ status: mocks.status, install: mocks.install }) },
}));
vi.mock("@/lib/flushPendingWrites", () => ({ flushPendingWrites: mocks.flushPendingWrites }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => ({ layouts: {} }) } }));

import { useInstallUpdate } from "./useInstallUpdate";
import { RELEASES_URL } from "./updates";

const available = (installable: boolean): UpdateStatus => ({
  kind: "available",
  update: { version: "9.0.0", notes: null, installable },
});

describe("useInstallUpdate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status = { kind: "idle" };
    mocks.hasRunningAgents.mockReturnValue(false);
  });

  const request = () => renderHook(() => useInstallUpdate()).result.current.requestInstall();

  it("does nothing without an available update", async () => {
    await request();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("opens the releases page for a build that cannot update itself", async () => {
    mocks.status = available(false);
    await request();
    expect(mocks.openUrl).toHaveBeenCalledWith(RELEASES_URL);
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("installs once confirmed, after saving pending writes", async () => {
    mocks.status = available(true);
    mocks.confirm.mockResolvedValue(true);
    await request();
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Install Atelier 9.0.0?", destructive: false }));
    expect(mocks.install).toHaveBeenCalled();
    expect(mocks.flushPendingWrites.mock.invocationCallOrder[0]).toBeLessThan(mocks.install.mock.invocationCallOrder[0]);
  });

  it("warns that running agents terminate", async () => {
    mocks.status = available(true);
    mocks.hasRunningAgents.mockReturnValue(true);
    mocks.confirm.mockResolvedValue(true);
    await request();
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({ destructive: true, description: expect.stringContaining("terminates every running session") }),
    );
  });

  it("installs nothing when cancelled", async () => {
    mocks.status = available(true);
    mocks.confirm.mockResolvedValue(false);
    await request();
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
