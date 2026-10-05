import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { useRetryToast } from "./useRetryToast";

type RetryAction = { label: string; onClick: () => void };

function lastRetryAction(): RetryAction {
  return toastError.mock.calls[toastError.mock.calls.length - 1][1].action as RetryAction;
}

beforeEach(() => {
  toastError.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("useRetryToast", () => {
  it("returns the action's value and does not toast on success", async () => {
    const { result } = renderHook(() => useRetryToast(vi.fn(), true));
    await expect(result.current(async () => "id-1", "Couldn't create")).resolves.toBe("id-1");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("logs, toasts the parsed error with a Retry action, and returns undefined on failure", async () => {
    const error = new Error("disk full");
    const { result } = renderHook(() => useRetryToast(vi.fn(), true));
    await expect(result.current(() => Promise.reject(error), "Couldn't create")).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("Couldn't create", error);
    expect(toastError).toHaveBeenCalledWith(
      "Couldn't create",
      expect.objectContaining({ description: "disk full", action: expect.objectContaining({ label: "Retry" }) }),
    );
  });

  it("Retry calls the latest retry callback, not the one captured at failure time", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ retry }) => useRetryToast(retry, true), {
      initialProps: { retry: first },
    });
    await result.current(() => Promise.reject(new Error("x")), "Failed");
    rerender({ retry: second });
    lastRetryAction().onClick();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("Retry does nothing once canRetry turns false", async () => {
    const retry = vi.fn();
    const { result, rerender } = renderHook(({ canRetry }) => useRetryToast(retry, canRetry), {
      initialProps: { canRetry: true },
    });
    await result.current(() => Promise.reject(new Error("x")), "Failed");
    rerender({ canRetry: false });
    lastRetryAction().onClick();
    expect(retry).not.toHaveBeenCalled();
  });

  it("Retry does nothing after unmount", async () => {
    const retry = vi.fn();
    const { result, unmount } = renderHook(() => useRetryToast(retry, true));
    await result.current(() => Promise.reject(new Error("x")), "Failed");
    unmount();
    lastRetryAction().onClick();
    expect(retry).not.toHaveBeenCalled();
  });
});
