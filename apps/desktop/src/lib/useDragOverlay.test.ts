import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDragOverlay } from "./useDragOverlay";

describe("useDragOverlay", () => {
  it("starts inactive", () => {
    const { result } = renderHook(() => useDragOverlay());
    expect(result.current.active).toBe(false);
  });

  it("activates on enter", () => {
    const { result } = renderHook(() => useDragOverlay());
    act(() => result.current.enter());
    expect(result.current.active).toBe(true);
  });

  it("stays active while a nested enter/leave pair is still balanced", () => {
    const { result } = renderHook(() => useDragOverlay());
    act(() => result.current.enter());
    act(() => result.current.enter());
    act(() => result.current.leave());
    expect(result.current.active).toBe(true);
  });

  it("deactivates once every nested enter has a matching leave", () => {
    const { result } = renderHook(() => useDragOverlay());
    act(() => result.current.enter());
    act(() => result.current.enter());
    act(() => result.current.leave());
    act(() => result.current.leave());
    expect(result.current.active).toBe(false);
  });

  it("clamps depth so an extra leave doesn't go negative", () => {
    const { result } = renderHook(() => useDragOverlay());
    act(() => result.current.leave());
    act(() => result.current.enter());
    expect(result.current.active).toBe(true);
  });

  it("reset forces inactive regardless of pending depth", () => {
    const { result } = renderHook(() => useDragOverlay());
    act(() => result.current.enter());
    act(() => result.current.enter());
    act(() => result.current.reset());
    expect(result.current.active).toBe(false);
  });
});
