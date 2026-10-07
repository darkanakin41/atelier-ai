import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockRead } = vi.hoisted(() => ({ mockRead: vi.fn() }));
vi.mock("@/lib/sessionStats", () => ({ readSessionStats: mockRead }));

import { useSessionStats } from "./sessionStats";
import type { SessionStats } from "@/lib/sessionStats";

const stats = { startedAt: "x", days: [] } as unknown as SessionStats;

describe("useSessionStats.refresh", () => {
  beforeEach(() => {
    mockRead.mockReset();
    useSessionStats.setState({ byId: {} });
  });

  it("stores the stats read for a session, passing the host through", async () => {
    mockRead.mockResolvedValue(stats);
    await useSessionStats.getState().refresh("cs-1", "box");
    expect(mockRead).toHaveBeenCalledWith("cs-1", "box");
    expect(useSessionStats.getState().byId["cs-1"]).toBe(stats);
  });

  it("stores null when the transcript does not exist yet", async () => {
    mockRead.mockResolvedValue(null);
    await useSessionStats.getState().refresh("cs-1");
    expect(useSessionStats.getState().byId).toEqual({ "cs-1": null });
  });

  it("keeps the last known stats when a read fails", async () => {
    useSessionStats.setState({ byId: { "cs-1": stats } });
    mockRead.mockRejectedValue(new Error("ssh down"));
    await useSessionStats.getState().refresh("cs-1");
    expect(useSessionStats.getState().byId["cs-1"]).toBe(stats);
  });

  it("skips a refresh while one for the same session is in flight", async () => {
    let resolve!: (v: SessionStats) => void;
    mockRead.mockReturnValueOnce(new Promise<SessionStats>((r) => (resolve = r)));
    const first = useSessionStats.getState().refresh("cs-1");
    await useSessionStats.getState().refresh("cs-1");
    expect(mockRead).toHaveBeenCalledTimes(1);
    resolve(stats);
    await first;
    mockRead.mockResolvedValue(stats);
    await useSessionStats.getState().refresh("cs-1");
    expect(mockRead).toHaveBeenCalledTimes(2);
  });
});
