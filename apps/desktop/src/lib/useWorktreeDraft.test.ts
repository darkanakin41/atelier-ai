import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useWorktreeDraft } from "./useWorktreeDraft";

describe("useWorktreeDraft", () => {
  it("derives the path from the branch name", () => {
    const { result } = renderHook(() => useWorktreeDraft("/repo"));
    act(() => result.current.setBranch("feature/x"));
    expect(result.current.path).toBe("../repo-feature-x");
  });

  it("re-derives when the folder changes", () => {
    const { result, rerender } = renderHook(({ folder }) => useWorktreeDraft(folder), { initialProps: { folder: "/a" } });
    act(() => result.current.setBranch("fix"));
    rerender({ folder: "/b" });
    expect(result.current.path).toBe("../b-fix");
  });

  it("keeps a hand-edited path, even an empty one, until reset", () => {
    const { result } = renderHook(() => useWorktreeDraft("/repo"));
    act(() => result.current.setPath(""));
    act(() => result.current.setBranch("fix"));
    expect(result.current.path).toBe("");
    act(() => result.current.reset());
    expect(result.current.branch).toBe("");
    act(() => result.current.setBranch("fix"));
    expect(result.current.path).toBe("../repo-fix");
  });
});
