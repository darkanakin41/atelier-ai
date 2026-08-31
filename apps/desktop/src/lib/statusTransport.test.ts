import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { statusTransport } from "./statusTransport";

describe("statusTransport command wrappers", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
  });

  it("startLocal invokes status_watch_start with the id", () => {
    mocks.invoke.mockResolvedValue("/tmp/status");
    statusTransport.startLocal("sess-1");
    expect(mocks.invoke).toHaveBeenCalledWith("status_watch_start", { id: "sess-1" });
  });

  it("startRemote invokes status_watch_remote_start with id, host and path", () => {
    mocks.invoke.mockResolvedValue(undefined);
    statusTransport.startRemote("sess-1", "box1", "/remote/status");
    expect(mocks.invoke).toHaveBeenCalledWith("status_watch_remote_start", {
      id: "sess-1",
      host: "box1",
      path: "/remote/status",
    });
  });

  it("stopLocal swallows a rejected invoke", async () => {
    mocks.invoke.mockRejectedValue(new Error("gone"));
    await expect(statusTransport.stopLocal("sess-1")).resolves.toBeUndefined();
    expect(mocks.invoke).toHaveBeenCalledWith("status_watch_stop", { id: "sess-1" });
  });

  it("stopRemote swallows a rejected invoke", async () => {
    mocks.invoke.mockRejectedValue(new Error("gone"));
    await expect(statusTransport.stopRemote("sess-1")).resolves.toBeUndefined();
    expect(mocks.invoke).toHaveBeenCalledWith("status_watch_remote_stop", { id: "sess-1" });
  });
});
