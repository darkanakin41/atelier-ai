import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useResizeMode } from "@/lib/useResizeMode";
import type { StepResizeFn } from "@/store/workspaces";

describe("useResizeMode", () => {
  let stepResize: StepResizeFn;

  beforeEach(() => {
    stepResize = vi.fn() as unknown as StepResizeFn;
  });

  function renderMode(activeId = "ws1", activeSessionId = "s1", onExit?: () => void) {
    return renderHook(
      ({ id, sid }: { id: string; sid: string }) =>
        useResizeMode(id, sid, stepResize, onExit),
      { initialProps: { id: activeId, sid: activeSessionId } },
    );
  }

  it("starts with resizeMode false", () => {
    const { result } = renderMode();
    expect(result.current[0]).toBe(false);
  });

  it("does not call stepResize for h/l/j/k when resizeMode is false", () => {
    renderMode();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
    expect(stepResize).not.toHaveBeenCalled();
  });

  it("calls stepResize with horizontal/-1 on h key", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); });
    expect(stepResize).toHaveBeenCalledWith("ws1", "s1", "horizontal", -1);
  });

  it("calls stepResize with horizontal/+1 on l key", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })); });
    expect(stepResize).toHaveBeenCalledWith("ws1", "s1", "horizontal", 1);
  });

  it("calls stepResize with vertical/-1 on k key", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
    expect(stepResize).toHaveBeenCalledWith("ws1", "s1", "vertical", -1);
  });

  it("calls stepResize with vertical/+1 on j key", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true })); });
    expect(stepResize).toHaveBeenCalledWith("ws1", "s1", "vertical", 1);
  });

  it("sets resizeMode to false on Escape", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(result.current[0]).toBe(false);
  });

  it("calls onExit when Escape fires while resizeMode is active", () => {
    const onExit = vi.fn();
    const { result } = renderMode("ws1", "s1", onExit);
    act(() => { result.current[1](true); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(result.current[0]).toBe(false);
    expect(onExit).toHaveBeenCalledOnce();
  });

  it("resets resizeMode to false when activeId changes (workspace switch)", () => {
    const { result, rerender } = renderMode("ws1", "s1");
    act(() => { result.current[1](true); });
    expect(result.current[0]).toBe(true);
    rerender({ id: "ws2", sid: "s2" });
    expect(result.current[0]).toBe(false);
  });

  it("tears down the capture listener when resizeMode becomes false", () => {
    const { result } = renderMode();
    act(() => { result.current[1](true); });
    act(() => { result.current[1](false); });
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); });
    expect(stepResize).not.toHaveBeenCalled();
  });

  describe("typing-target guard (#404)", () => {
    function focusInput(): HTMLInputElement {
      const input = document.createElement("input");
      document.body.appendChild(input);
      input.focus();
      return input;
    }

    afterEach(() => {
      document.body.innerHTML = "";
    });

    it("does not resize on h/j/k/l while an input is focused", () => {
      const input = focusInput();
      const { result } = renderMode();
      act(() => { result.current[1](true); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true })); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true })); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true })); });
      expect(stepResize).not.toHaveBeenCalled();
    });

    it("does not resize on h/j/k/l while a textarea is focused", () => {
      const textarea = document.createElement("textarea");
      document.body.appendChild(textarea);
      textarea.focus();
      const { result } = renderMode();
      act(() => { result.current[1](true); });
      act(() => { textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); });
      expect(stepResize).not.toHaveBeenCalled();
    });

    it("does not exit resize mode on Escape while an input is focused", () => {
      const input = focusInput();
      const { result } = renderMode();
      act(() => { result.current[1](true); });
      act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(result.current[0]).toBe(true);
    });

    it("still resizes on h/j/k/l once focus leaves the input", () => {
      const input = focusInput();
      const { result } = renderMode();
      act(() => { result.current[1](true); });
      input.blur();
      document.body.focus();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true })); });
      expect(stepResize).toHaveBeenCalledWith("ws1", "s1", "horizontal", -1);
    });
  });
});
