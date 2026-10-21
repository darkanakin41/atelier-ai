import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRead, mockForget } = vi.hoisted(() => ({ mockRead: vi.fn(), mockForget: vi.fn() }));
vi.mock("@/lib/sessionStats", () => ({ readSessionStats: mockRead, forgetSessionStats: mockForget }));

import { useSessionStats } from "./sessionStats";
import type { SessionStats, SessionStatsRead } from "@/lib/sessionStats";

const stats = { startedAt: "x", days: [] } as unknown as SessionStats;
const newer = { startedAt: "y", days: [] } as unknown as SessionStats;
const fresh = (version: string, s: SessionStats = stats): SessionStatsRead => ({ kind: "fresh", version, stats: s });

describe("useSessionStats", () => {
  let n = 0;
  let id: string;
  beforeEach(() => {
    mockRead.mockReset();
    mockForget.mockReset().mockResolvedValue(undefined);
    useSessionStats.setState({ byId: {} });
    // Module-level version/in-flight bookkeeping survives setState, so each
    // test gets its own session id.
    id = `cs-${++n}`;
  });

  it("stores fresh stats, passing the host through", async () => {
    mockRead.mockResolvedValue(fresh("v1"));
    await useSessionStats.getState().refresh(id, "box");
    expect(mockRead).toHaveBeenCalledWith(id, "box", undefined, undefined);
    expect(useSessionStats.getState().byId[id]).toBe(stats);
  });

  it("sends the last version back and keeps the cached stats when unchanged", async () => {
    mockRead.mockResolvedValueOnce(fresh("v1"));
    await useSessionStats.getState().refresh(id);
    mockRead.mockResolvedValueOnce({ kind: "unchanged" });
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, "v1", undefined);
    expect(useSessionStats.getState().byId[id]).toBe(stats);
  });

  it("stores null and drops the version when the transcript is missing", async () => {
    mockRead.mockResolvedValueOnce(fresh("v1"));
    await useSessionStats.getState().refresh(id);
    mockRead.mockResolvedValueOnce({ kind: "missing" });
    await useSessionStats.getState().refresh(id);
    expect(useSessionStats.getState().byId[id]).toBeNull();
    mockRead.mockResolvedValueOnce({ kind: "missing" });
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, undefined, undefined);
  });

  it("keeps the last known stats when a read fails", async () => {
    useSessionStats.setState({ byId: { [id]: stats } });
    mockRead.mockRejectedValue(new Error("ssh down"));
    await useSessionStats.getState().refresh(id);
    expect(useSessionStats.getState().byId[id]).toBe(stats);
  });

  it("runs exactly one follow-up read for calls made while a read is in flight", async () => {
    let resolve!: (v: SessionStatsRead) => void;
    mockRead.mockReturnValueOnce(new Promise<SessionStatsRead>((r) => (resolve = r)));
    mockRead.mockResolvedValueOnce(fresh("v2", newer));
    const first = useSessionStats.getState().refresh(id);
    await useSessionStats.getState().refresh(id);
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenCalledTimes(1);
    resolve(fresh("v1"));
    await first;
    expect(mockRead).toHaveBeenCalledTimes(2);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, "v1", undefined);
    expect(useSessionStats.getState().byId[id]).toBe(newer);
  });

  it("forget drops a session's stats and version", async () => {
    mockRead.mockResolvedValue(fresh("v1"));
    await useSessionStats.getState().refresh(id);
    useSessionStats.getState().forget(id);
    expect(id in useSessionStats.getState().byId).toBe(false);
    expect(mockForget).toHaveBeenCalledWith(id);
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, undefined, undefined);
  });

  it("does not keep a null version, so the next read is a full one", async () => {
    mockRead.mockResolvedValue({ kind: "fresh", version: null, stats });
    await useSessionStats.getState().refresh(id);
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, undefined, undefined);
    expect(useSessionStats.getState().byId[id]).toBe(stats);
  });

  it("a read in flight when the session is forgotten does not write it back", async () => {
    let resolve!: (v: SessionStatsRead) => void;
    mockRead.mockReturnValueOnce(new Promise<SessionStatsRead>((r) => (resolve = r)));
    const read = useSessionStats.getState().refresh(id);
    useSessionStats.getState().forget(id);
    resolve(fresh("v1"));
    await read;
    expect(id in useSessionStats.getState().byId).toBe(false);
    expect(mockForget).toHaveBeenCalledTimes(2);
    mockRead.mockResolvedValueOnce(fresh("v2"));
    await useSessionStats.getState().refresh(id);
    expect(mockRead).toHaveBeenLastCalledWith(id, undefined, undefined, undefined);
    expect(useSessionStats.getState().byId[id]).toBe(stats);
  });

  it("forget swallows a failed backend release", () => {
    mockForget.mockRejectedValue(new Error("ipc down"));
    expect(() => useSessionStats.getState().forget(id)).not.toThrow();
  });

  it("forget is a no-op for an unknown session", () => {
    const before = useSessionStats.getState();
    useSessionStats.getState().forget("never-seen");
    expect(useSessionStats.getState()).toBe(before);
  });
});
