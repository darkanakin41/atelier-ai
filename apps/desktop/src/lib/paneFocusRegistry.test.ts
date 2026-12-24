import { describe, it, expect, vi, afterEach } from "vitest";
import { registerPaneFocus, focusActivePane, focusPaneOnceUncovered, paneFocusWrapperSelector, setPanesCovered } from "./paneFocusRegistry";

describe("paneFocusRegistry", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("calls the registered handler for that sessionId", () => {
    const handler = vi.fn();
    registerPaneFocus("call-1", handler);
    focusActivePane("call-1");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("waits for covered panes to show, then gives the focus to the last pane asked for, once", () => {
    const first = vi.fn();
    const second = vi.fn();
    registerPaneFocus("covered-1", first);
    registerPaneFocus("covered-2", second);
    focusPaneOnceUncovered("covered-1");
    expect(first).toHaveBeenCalledTimes(1);

    setPanesCovered(true);
    focusPaneOnceUncovered("covered-1");
    focusPaneOnceUncovered("covered-2");
    expect(second).not.toHaveBeenCalled();
    setPanesCovered(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    setPanesCovered(true);
    setPanesCovered(false);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("does not call a handler registered for a different sessionId", () => {
    const handler = vi.fn();
    registerPaneFocus("other-1", handler);
    focusActivePane("other-2");
    expect(handler).not.toHaveBeenCalled();
  });

  it("unregister removes the handler", () => {
    const handler = vi.fn();
    const unregister = registerPaneFocus("unreg-1", handler);
    unregister();
    focusActivePane("unreg-1");
    expect(handler).not.toHaveBeenCalled();
  });

  it("unregister is a no-op when a newer handler has since replaced it", () => {
    const first = vi.fn();
    const second = vi.fn();
    const unregisterFirst = registerPaneFocus("replace-1", first);
    registerPaneFocus("replace-1", second);
    unregisterFirst();
    focusActivePane("replace-1");
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("is a no-op when sessionId is undefined", () => {
    const handler = vi.fn();
    registerPaneFocus("undef-1", handler);
    expect(() => focusActivePane(undefined)).not.toThrow();
    expect(handler).not.toHaveBeenCalled();
  });

  it("falls back to focusing the pane wrapper element when no handler is registered", () => {
    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-pane-focus-wrapper", "s3");
    wrapper.tabIndex = -1;
    document.body.appendChild(wrapper);
    const focusSpy = vi.spyOn(wrapper, "focus");

    focusActivePane("s3");

    expect(focusSpy).toHaveBeenCalledTimes(1);
  });

  it("does nothing when neither a handler nor a wrapper element exists", () => {
    expect(() => focusActivePane("missing")).not.toThrow();
  });

  it("paneFocusWrapperSelector produces the attribute selector used to find the wrapper", () => {
    expect(paneFocusWrapperSelector("s1")).toBe('[data-pane-focus-wrapper="s1"]');
  });
});
