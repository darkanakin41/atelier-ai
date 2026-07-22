import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const mockBuild = vi.hoisted(() => vi.fn());
vi.mock("@/lib/multiRootContext", () => ({
  buildMultiRootContext: mockBuild,
  isMultiRoot: (folders?: string[]) => (folders?.length ?? 0) > 1,
}));

import { useMultiRootContext } from "./useMultiRootContext";

beforeEach(() => {
  mockBuild.mockReset();
});

describe("useMultiRootContext", () => {
  it("returns undefined and does not fetch when folders is undefined", () => {
    const { result } = renderHook(() => useMultiRootContext("/repo", undefined));
    expect(result.current).toBeUndefined();
    expect(mockBuild).not.toHaveBeenCalled();
  });

  it("returns undefined and does not fetch when there is only one secondary folder", () => {
    const { result } = renderHook(() => useMultiRootContext("/repo", ["/repo/backend"]));
    expect(result.current).toBeUndefined();
    expect(mockBuild).not.toHaveBeenCalled();
  });

  it("fetches and returns the combined context when folders.length > 1", async () => {
    mockBuild.mockResolvedValue("merged context");
    const { result } = renderHook(() => useMultiRootContext("/repo", ["/repo/backend", "/repo/shared"]));

    await waitFor(() => expect(result.current).toBe("merged context"));
    expect(mockBuild).toHaveBeenCalledWith("/repo", ["/repo/backend", "/repo/shared"]);
  });

  it("falls back to undefined (not an unhandled rejection) when the fetch fails", async () => {
    mockBuild.mockRejectedValue({ code: "parse_error", message: "not a valid UTF-8 text file" });
    const { result } = renderHook(() => useMultiRootContext("/repo", ["/repo/a", "/repo/b"]));

    await waitFor(() => expect(mockBuild).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });

  it("re-fetches when the folder set changes", async () => {
    mockBuild.mockResolvedValueOnce("first").mockResolvedValueOnce("second");
    const { result, rerender } = renderHook(
      ({ folders }: { folders: string[] }) => useMultiRootContext("/repo", folders),
      { initialProps: { folders: ["/repo/a", "/repo/b"] } },
    );
    await waitFor(() => expect(result.current).toBe("first"));

    rerender({ folders: ["/repo/a", "/repo/c"] });
    await waitFor(() => expect(result.current).toBe("second"));
    expect(mockBuild).toHaveBeenCalledTimes(2);
  });
});
