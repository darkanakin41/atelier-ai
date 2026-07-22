import { describe, it, expect, vi, beforeEach } from "vitest";
import type { StatusEventDetail } from "./statusTransport";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  subscribeById: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./tauriEventSubscription", () => ({ subscribeById: mocks.subscribeById }));

import { statusTransport } from "./statusTransport";

type RawPayload = { id: string; event: string; toolName?: string; toolTarget?: string };

/** Drives a raw payload through onStatus by capturing the onMatch handler the
 * transport hands to subscribeById, then returns the (event, detail) pairs the
 * consumer callback received. */
function forward(payloads: RawPayload[]): Array<[string, StatusEventDetail]> {
  let onMatch: ((p: RawPayload) => void) | undefined;
  mocks.subscribeById.mockImplementation((_event, _id, cb) => {
    onMatch = cb;
    return () => {};
  });
  const received: Array<[string, StatusEventDetail]> = [];
  statusTransport.onStatus("sess-1", (event, detail) => received.push([event, detail]));
  for (const p of payloads) onMatch!(p);
  return received;
}

describe("statusTransport.onStatus", () => {
  beforeEach(() => {
    mocks.invoke.mockReset();
    mocks.subscribeById.mockReset();
  });

  it("subscribes to the status-event channel scoped to the session id", () => {
    mocks.subscribeById.mockReturnValue(() => {});
    statusTransport.onStatus("sess-1", () => {});
    expect(mocks.subscribeById).toHaveBeenCalledWith("status-event", "sess-1", expect.any(Function));
  });

  it("forwards a 'tool' event with toolName/toolTarget in the detail", () => {
    const received = forward([
      { id: "sess-1", event: "tool", toolName: "Edit", toolTarget: "src/app.ts" },
    ]);
    expect(received).toEqual([["tool", { toolName: "Edit", toolTarget: "src/app.ts" }]]);
  });

  it("forwards a 'blocked' event with no tool fields as an empty detail", () => {
    const received = forward([{ id: "sess-1", event: "blocked" }]);
    expect(received).toEqual([["blocked", { toolName: undefined, toolTarget: undefined }]]);
  });

  it("carries tool detail on a 'blocked' event when the payload has it", () => {
    const received = forward([
      { id: "sess-1", event: "blocked", toolName: "Bash", toolTarget: "rm -rf /" },
    ]);
    expect(received).toEqual([["blocked", { toolName: "Bash", toolTarget: "rm -rf /" }]]);
  });

  it("forwards partial tool detail (only toolName present)", () => {
    const received = forward([{ id: "sess-1", event: "tool", toolName: "Read" }]);
    expect(received).toEqual([["tool", { toolName: "Read", toolTarget: undefined }]]);
  });

  it("returns the unsubscribe function from subscribeById unchanged", () => {
    const unsub = vi.fn();
    mocks.subscribeById.mockReturnValue(unsub);
    const off = statusTransport.onStatus("sess-1", () => {});
    off();
    expect(off).toBe(unsub);
    expect(unsub).toHaveBeenCalledOnce();
  });
});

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
});
