import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRawQueryToggle } from "./useRawQueryToggle";

describe("useRawQueryToggle", () => {
  it("derives initial mode and text from the query key", () => {
    const { result } = renderHook(() =>
      useRawQueryToggle({ value: { jql: "project = FOO" }, onChange: vi.fn(), queryKey: "jql", compose: () => "" }),
    );
    expect(result.current.mode).toBe(true);
    expect(result.current.text).toBe("project = FOO");
  });

  it("starts in guided mode when the query key is absent", () => {
    const { result } = renderHook(() =>
      useRawQueryToggle({ value: { project: "FOO" }, onChange: vi.fn(), queryKey: "jql", compose: () => "" }),
    );
    expect(result.current.mode).toBe(false);
    expect(result.current.text).toBe("");
  });

  it("composes the query and emits only the query key when no preserve keys", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({ value: { project: "FOO" }, onChange, queryKey: "jql", compose: () => "composed" }),
    );
    act(() => result.current.toggle(true));
    expect(onChange).toHaveBeenLastCalledWith({ jql: "composed" });
    expect(result.current.mode).toBe(true);
    expect(result.current.text).toBe("composed");
  });

  it("preserves set preserve-keys across the toggle", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({
        value: { org: "acme", state: "open" },
        onChange,
        queryKey: "search",
        preserveKeys: ["org"],
        compose: () => "composed",
      }),
    );
    act(() => result.current.toggle(true));
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme", search: "composed" });
  });

  it("omits an unset preserve-key so no undefined value is emitted", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({
        value: { state: "open" },
        onChange,
        queryKey: "search",
        preserveKeys: ["org"],
        compose: () => "composed",
      }),
    );
    act(() => result.current.toggle(true));
    const last = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(last).toEqual({ search: "composed" });
    expect(last).not.toHaveProperty("org");
  });

  it("drops the query key on toggle-off", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({
        value: { org: "acme", search: "is:issue org:acme" },
        onChange,
        queryKey: "search",
        preserveKeys: ["org"],
        compose: () => "",
      }),
    );
    act(() => result.current.toggle(false));
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme" });
    expect(result.current.mode).toBe(false);
  });

  it("resets mode and text to guided without emitting", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({
        value: { org: "acme", search: "is:issue org:acme" },
        onChange,
        queryKey: "search",
        preserveKeys: ["org"],
        compose: () => "",
      }),
    );
    expect(result.current.mode).toBe(true);
    act(() => result.current.reset());
    expect(result.current.mode).toBe(false);
    expect(result.current.text).toBe("");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("emits preserved keys plus the query key when text changes", () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useRawQueryToggle({
        value: { org: "acme" },
        onChange,
        queryKey: "search",
        preserveKeys: ["org"],
        compose: () => "",
      }),
    );
    act(() => result.current.setText("is:pr"));
    expect(onChange).toHaveBeenLastCalledWith({ org: "acme", search: "is:pr" });
    expect(result.current.text).toBe("is:pr");
  });
});
