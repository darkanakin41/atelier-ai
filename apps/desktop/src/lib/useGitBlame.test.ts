import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const { mockReadGitBlame } = vi.hoisted(() => ({ mockReadGitBlame: vi.fn() }));
vi.mock("@/lib/gitBlame", async () => {
  const actual = await vi.importActual<typeof import("@/lib/gitBlame")>("@/lib/gitBlame");
  return { ...actual, readGitBlame: mockReadGitBlame };
});

import { useGitBlame } from "@/lib/useGitBlame";

beforeEach(() => {
  mockReadGitBlame.mockReset();
});

describe("useGitBlame", () => {
  it("stays idle when disabled", () => {
    const { result } = renderHook(() => useGitBlame(false, "/repo", "/repo/a.ts"));
    expect(result.current.status).toBe("idle");
    expect(mockReadGitBlame).not.toHaveBeenCalled();
  });

  it("stays idle when no folder is given", () => {
    const { result } = renderHook(() => useGitBlame(true, undefined, "/repo/a.ts"));
    expect(result.current.status).toBe("idle");
    expect(mockReadGitBlame).not.toHaveBeenCalled();
  });

  it("goes through loading then ready, keyed by line number", async () => {
    mockReadGitBlame.mockResolvedValue([
      { line: 1, commitHash: "aaa", author: "Alice", date: "2024-01-01T00:00:00+00:00" },
      { line: 2, commitHash: "bbb", author: "Bob", date: "2024-01-02T00:00:00+00:00" },
    ]);
    const { result } = renderHook(() => useGitBlame(true, "/repo", "/repo/a.ts"));
    expect(result.current.status).toBe("loading");

    await waitFor(() => expect(result.current.status).toBe("ready"));
    if (result.current.status !== "ready") throw new Error("expected ready");
    expect(result.current.byLine.get(1)?.author).toBe("Alice");
    expect(result.current.byLine.get(2)?.author).toBe("Bob");
  });

  it("passes the path relative to folder, not the absolute one", async () => {
    mockReadGitBlame.mockResolvedValue([]);
    renderHook(() => useGitBlame(true, "/repo", "/repo/src/a.ts", "dev.example.com"));
    await waitFor(() =>
      expect(mockReadGitBlame).toHaveBeenCalledWith("/repo", "src/a.ts", "dev.example.com"),
    );
  });

  it("surfaces a rejection as an error state with its message", async () => {
    mockReadGitBlame.mockRejectedValue({ code: "git_error", message: "file too large for blame" });
    const { result } = renderHook(() => useGitBlame(true, "/repo", "/repo/a.ts"));

    await waitFor(() => expect(result.current.status).toBe("error"));
    if (result.current.status !== "error") throw new Error("expected error");
    expect(result.current.message).toBe("file too large for blame");
  });

  it("resets to idle when disabled after being enabled", async () => {
    mockReadGitBlame.mockResolvedValue([]);
    const { result, rerender } = renderHook(({ enabled }) => useGitBlame(enabled, "/repo", "/repo/a.ts"), {
      initialProps: { enabled: true },
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender({ enabled: false });
    expect(result.current.status).toBe("idle");
  });
});
