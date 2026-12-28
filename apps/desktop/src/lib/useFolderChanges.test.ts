import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GitDiff } from "@/lib/gitDiff";
import type { FolderRead } from "@/lib/finishedSessions";

const git = vi.hoisted(() => ({ local: vi.fn(), remote: vi.fn() }));
vi.mock("@/lib/gitDiff", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gitDiff")>()),
  readGitDiff: git.local,
  readRemoteGitDiff: git.remote,
}));

import { HOST_READ_TIMEOUT_MS } from "./hostReads";
import { useFolderChanges } from "./useFolderChanges";
import { useProjectChecks } from "@/store/projectChecks";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";

function diff(files: number, untrackedError?: string): GitDiff {
  const list = Array.from({ length: files }, (_, i) => ({ path: `f${i}`, status: "M", staged: false, hunks: [] }));
  return Object.assign(list, untrackedError ? { untrackedError } : {});
}

function deferred() {
  let resolve!: (d: GitDiff) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<GitDiff>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const folder = (name: string, finishedAt = 1, host?: string): FolderRead => ({ key: `${host ?? ""}|${name}`, host, folder: name, finishedAt });
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const setup = (folders: FolderRead[]) => renderHook((props: FolderRead[]) => useFolderChanges(props), { initialProps: folders });

beforeEach(() => {
  vi.useFakeTimers();
  git.local.mockReset().mockResolvedValue(diff(1));
  git.remote.mockReset().mockResolvedValue(diff(1));
});
afterEach(() => vi.useRealTimers());

describe("useFolderChanges", () => {
  it("reads once, and again only when a later agent finishes", async () => {
    const { result, rerender } = setup([folder("/a", 5)]);
    expect(result.current.byFolder["|/a"]).toEqual({ status: "reading" });
    await flush();
    expect(result.current.byFolder["|/a"]).toMatchObject({ status: "ready", summary: { files: 1 } });
    rerender([folder("/a", 3)]);
    await act(async () => { await vi.advanceTimersByTimeAsync(600_000); });
    expect(git.local).toHaveBeenCalledTimes(1);
    rerender([folder("/a", 6)]);
    expect(git.local).toHaveBeenCalledTimes(2);
    await flush();
  });

  it("drops an older read that lands after a newer one", async () => {
    const [older, newer] = [deferred(), deferred()];
    git.local.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    const { result, rerender } = setup([folder("/a", 1)]);
    rerender([folder("/a", 2)]);
    newer.resolve(diff(2));
    await flush();
    older.resolve(diff(9));
    await flush();
    expect(result.current.byFolder["|/a"]).toMatchObject({ summary: { files: 2 } });
  });

  it("reports a failed read, and reads again on request", async () => {
    git.local.mockRejectedValueOnce(new Error("no"));
    const { result } = setup([folder("/a")]);
    await flush();
    expect(result.current.byFolder["|/a"]).toEqual({ status: "failed" });
    act(() => result.current.read(folder("/a")));
    expect(result.current.byFolder["|/a"]).toEqual({ status: "reading" });
    await flush();
    expect(result.current.byFolder["|/a"].status).toBe("ready");
  });

  it("does not take an incomplete list for the whole of the changes", async () => {
    git.local.mockResolvedValueOnce(diff(0, "denied")).mockResolvedValueOnce(diff(2, "denied"));
    const { result } = setup([folder("/a"), folder("/b")]);
    await flush();
    expect(result.current.byFolder["|/a"]).toEqual({ status: "failed" });
    expect(result.current.byFolder["|/b"]).toMatchObject({ summary: { files: 2, atLeast: true } });
  });

  it("asks one host one thing at a time, and gives up on a read that hangs", async () => {
    git.remote.mockReturnValueOnce(deferred().promise);
    const { result } = setup([folder("/a", 1, "h1"), folder("/b", 1, "h1"), folder("/c", 1, "h2")]);
    await flush();
    expect(git.remote.mock.calls).toEqual([["h1", "/a"], ["h2", "/c"]]);
    await act(async () => { await vi.advanceTimersByTimeAsync(HOST_READ_TIMEOUT_MS); });
    expect(result.current.byFolder["h1|/a"]).toEqual({ status: "failed" });
    expect(result.current.byFolder["h1|/b"].status).toBe("ready");
  });

  it("skips the waiting reads of a page that was left", async () => {
    const first = deferred();
    git.remote.mockReturnValueOnce(first.promise);
    const { unmount } = setup([folder("/a", 1, "h3"), folder("/b", 1, "h3")]);
    await flush();
    unmount();
    first.resolve(diff(1));
    await flush();
    expect(git.remote).toHaveBeenCalledTimes(1);
  });

  it("leaves the summary of the open panel alone", async () => {
    useWorkspaceGitSummary.setState({ byWorkspace: {} });
    setup([folder("/a")]);
    await flush();
    expect(useWorkspaceGitSummary.getState().byWorkspace).toEqual({});
  });

  it("reads again if the files changed since the check of the folder", async () => {
    const refreshWorkState = vi.fn(async () => {});
    useProjectChecks.setState({ refreshWorkState });
    setup([folder("/a", 1, "h4")]);
    await flush();
    expect(refreshWorkState).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ folder: "/a", host: "h4" }));
  });
});
