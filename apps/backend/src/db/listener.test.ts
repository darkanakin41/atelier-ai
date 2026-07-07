import { describe, it, expect, vi } from "vitest";

const mockSubscriber = vi.hoisted(() => ({
  connect: vi.fn().mockResolvedValue(undefined),
  listenTo: vi.fn().mockResolvedValue(undefined),
  close: vi.fn().mockResolvedValue(undefined),
  events: { on: vi.fn() },
  notifications: { on: vi.fn() },
}));

vi.mock("pg-listen", () => ({ default: vi.fn(() => mockSubscriber) }));

describe("db/listener", () => {
  it("does not connect at import time", async () => {
    await import("./listener.js");
    expect(mockSubscriber.connect).not.toHaveBeenCalled();
  });

  it("startListener connects and listens to the channel", async () => {
    const { startListener, CHANNEL } = await import("./listener.js");
    await startListener();
    expect(mockSubscriber.connect).toHaveBeenCalled();
    expect(mockSubscriber.listenTo).toHaveBeenCalledWith(CHANNEL);
  });

  it("stopListener closes the subscriber", async () => {
    const { stopListener } = await import("./listener.js");
    await stopListener();
    expect(mockSubscriber.close).toHaveBeenCalled();
  });
});
