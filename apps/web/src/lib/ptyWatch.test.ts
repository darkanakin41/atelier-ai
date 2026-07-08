import { describe, it, expect, vi, beforeEach } from "vitest";

let lastWs: MockWebSocket | null = null;

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readonly url: string;
  readyState = MockWebSocket.OPEN;
  send = vi.fn();
  close = vi.fn();
  onopen: ((e: Event) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    lastWs = this;
    setTimeout(() => this.onopen?.(new Event("open")), 0);
  }
}

vi.stubGlobal("WebSocket", Object.assign(MockWebSocket, { OPEN: 1, CLOSED: 3 }));

const { PtyWatcher, fromBase64 } = await import("./ptyWatch");

const WATCH_URL = "ws://localhost:3000/sessions/s1/watch";

beforeEach(() => {
  lastWs = null;
});

describe("PtyWatcher.connect", () => {
  it("resolves once the socket opens", async () => {
    const watcher = new PtyWatcher();
    await expect(watcher.connect(WATCH_URL, () => {})).resolves.toBeUndefined();
  });

  it("invokes onMessage with each raw frame received", async () => {
    const watcher = new PtyWatcher();
    const onMessage = vi.fn();
    await watcher.connect(WATCH_URL, onMessage);

    lastWs!.onmessage?.({ data: '{"type":"closed"}' } as MessageEvent);

    expect(onMessage).toHaveBeenCalledWith('{"type":"closed"}');
  });

  it("invokes onClose when the socket closes unexpectedly", async () => {
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(WATCH_URL, () => {}, onClose);

    lastWs!.onclose?.(new Event("close"));

    expect(onClose).toHaveBeenCalled();
  });
});

describe("PtyWatcher.close", () => {
  it("closes the underlying socket", async () => {
    const watcher = new PtyWatcher();
    await watcher.connect(WATCH_URL, () => {});
    watcher.close();
    expect(lastWs!.close).toHaveBeenCalled();
  });

  it("does not invoke onClose after a deliberate close", async () => {
    const watcher = new PtyWatcher();
    const onClose = vi.fn();
    await watcher.connect(WATCH_URL, () => {}, onClose);
    watcher.close();
    lastWs!.onclose?.(new Event("close"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("fromBase64", () => {
  it("round-trips through btoa", () => {
    const original = new TextEncoder().encode("hello pty");
    const b64 = btoa(String.fromCharCode(...original));
    expect(Array.from(fromBase64(b64))).toEqual(Array.from(original));
  });
});
