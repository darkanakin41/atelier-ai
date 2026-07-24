import { describe, it, expect, vi, beforeEach } from "vitest";

const eventApi = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventApi.listen }));

const { subscribeById, subscribeByPaneId } = await import("./tauriEventSubscription");

type Handler = (e: { payload: unknown }) => void;

describe("subscribeById", () => {
  let handler: Handler;
  let unlisten: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    eventApi.listen.mockReset();
    unlisten = vi.fn();
    eventApi.listen.mockImplementation((_event: string, cb: Handler) => {
      handler = cb;
      return Promise.resolve(unlisten);
    });
  });

  it("calls onMatch with the payload when the event id matches", async () => {
    const onMatch = vi.fn();
    subscribeById("preview:event", "abc", onMatch);
    await Promise.resolve();

    handler({ payload: { id: "abc", value: 1 } });

    expect(onMatch).toHaveBeenCalledTimes(1);
    expect(onMatch).toHaveBeenCalledWith({ id: "abc", value: 1 });
  });

  it("does not call onMatch when the event id does not match", async () => {
    const onMatch = vi.fn();
    subscribeById("preview:event", "abc", onMatch);
    await Promise.resolve();

    handler({ payload: { id: "other", value: 1 } });

    expect(onMatch).not.toHaveBeenCalled();
  });

  it("subscribes to the given event channel", () => {
    subscribeById("preview:event", "abc", vi.fn());
    expect(eventApi.listen).toHaveBeenCalledWith("preview:event", expect.any(Function));
  });
});

describe("subscribeByPaneId", () => {
  let handler: Handler;
  let unlisten: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    eventApi.listen.mockReset();
    unlisten = vi.fn();
    eventApi.listen.mockImplementation((_event: string, cb: Handler) => {
      handler = cb;
      return Promise.resolve(unlisten);
    });
  });

  it("calls onMatch with the payload when the paneId matches", async () => {
    const onMatch = vi.fn();
    subscribeByPaneId("preview:pane", "pane-1", onMatch);
    await Promise.resolve();

    handler({ payload: { paneId: "pane-1", data: "x" } });

    expect(onMatch).toHaveBeenCalledTimes(1);
    expect(onMatch).toHaveBeenCalledWith({ paneId: "pane-1", data: "x" });
  });

  it("does not call onMatch when the paneId does not match", async () => {
    const onMatch = vi.fn();
    subscribeByPaneId("preview:pane", "pane-1", onMatch);
    await Promise.resolve();

    handler({ payload: { paneId: "pane-2", data: "x" } });

    expect(onMatch).not.toHaveBeenCalled();
  });
});

describe("subscribe cleanup / unsubscribe race handling", () => {
  it("calls the real unlisten function when cleanup runs after listen() resolved", async () => {
    eventApi.listen.mockReset();
    const unlisten = vi.fn();
    eventApi.listen.mockResolvedValue(unlisten);

    const cleanup = subscribeById("preview:event", "abc", vi.fn());
    await Promise.resolve();

    cleanup();

    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("calls unlisten once listen() resolves when cleanup runs before the promise resolves", async () => {
    eventApi.listen.mockReset();
    const unlisten = vi.fn();
    let resolveListen!: (fn: () => void) => void;
    eventApi.listen.mockReturnValue(
      new Promise<() => void>((resolve) => {
        resolveListen = resolve;
      }),
    );

    const cleanup = subscribeById("preview:event", "abc", vi.fn());

    // Unsubscribe before listen() has resolved.
    cleanup();
    expect(unlisten).not.toHaveBeenCalled();

    // Now resolve the underlying listen() promise; the late-arriving unlisten
    // fn must be invoked immediately rather than stored (leaked).
    resolveListen(unlisten);
    await Promise.resolve();

    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
