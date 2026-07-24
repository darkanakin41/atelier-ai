import { describe, it, expect, beforeEach } from "vitest";
import { useOverlayVisibility, subscribeOverlayObserver } from "./overlayVisibility";

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("overlayVisibility", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    useOverlayVisibility.setState({ anyOverlayOpen: false });
  });

  it("starts false when no subscriber has attached yet", () => {
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);
  });

  it("flips true when a Radix-style open overlay content node is added", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const el = document.createElement("div");
    el.setAttribute("data-slot", "popover-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);

    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    unsubscribe();
  });

  it("flips false again once the overlay closes (data-state attribute change)", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const el = document.createElement("div");
    el.setAttribute("data-slot", "dialog-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    el.setAttribute("data-state", "closed");
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);

    unsubscribe();
  });

  it("ignores a content node whose data-state is not open", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const el = document.createElement("div");
    el.setAttribute("data-slot", "select-content");
    el.setAttribute("data-state", "closed");
    document.body.appendChild(el);

    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);

    unsubscribe();
  });

  it("ignores a node with data-state=open whose data-slot does not end in -content", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const el = document.createElement("div");
    el.setAttribute("data-slot", "sheet-trigger");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);

    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);

    unsubscribe();
  });

  it("detects a sonner toast even without the Radix data-slot/data-state markers", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const toast = document.createElement("li");
    toast.setAttribute("data-sonner-toast", "");
    document.body.appendChild(toast);

    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    unsubscribe();
  });

  it("flips false once the toast is removed", async () => {
    const unsubscribe = subscribeOverlayObserver();
    const toast = document.createElement("li");
    toast.setAttribute("data-sonner-toast", "");
    document.body.appendChild(toast);
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    toast.remove();
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);

    unsubscribe();
  });

  it("stops observing once every subscriber has unsubscribed (ref-counted)", async () => {
    const unsubscribeA = subscribeOverlayObserver();
    const unsubscribeB = subscribeOverlayObserver();
    unsubscribeA();

    // Still one active subscriber — mutations must still be observed.
    const el = document.createElement("div");
    el.setAttribute("data-slot", "popover-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    unsubscribeB();
  });

  it("stops reacting to mutations once the last subscriber unsubscribes", async () => {
    const unsubscribe = subscribeOverlayObserver();
    unsubscribe();

    const el = document.createElement("div");
    el.setAttribute("data-slot", "popover-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);
    await flushMicrotasks();

    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);
  });

  it("recomputes immediately on re-subscribe so a stale value from before full teardown doesn't linger", async () => {
    const first = subscribeOverlayObserver();
    const el = document.createElement("div");
    el.setAttribute("data-slot", "popover-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);
    await flushMicrotasks();
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);

    // Full teardown while the overlay element is still (unrealistically) present —
    // the store must not still claim it's open once the observer restarts.
    first();
    el.remove();
    const second = subscribeOverlayObserver();

    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(false);
    second();
  });

  it("unsubscribe is idempotent — calling it twice does not double-decrement the ref count", async () => {
    const keepAlive = subscribeOverlayObserver();
    const unsubscribe = subscribeOverlayObserver();
    unsubscribe();
    unsubscribe(); // second call must be a no-op, not an extra decrement

    const el = document.createElement("div");
    el.setAttribute("data-slot", "popover-content");
    el.setAttribute("data-state", "open");
    document.body.appendChild(el);
    await flushMicrotasks();

    // If the double-decrement had torn the observer down, this would still be false.
    expect(useOverlayVisibility.getState().anyOverlayOpen).toBe(true);
    keepAlive();
  });
});
