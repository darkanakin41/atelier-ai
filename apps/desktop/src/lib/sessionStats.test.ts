import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Session } from "@/lib/workspaceTypes";
import type { DayModel } from "@/lib/usage";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import {
  compactStatsParts,
  contextTone,
  contextWindowFor,
  fmtDuration,
  readSessionStats,
  statsBreakdown,
  statsBreakdownText,
  statsSessionId,
  statusBarStatsParts,
  summarizeSessionStats,
  type SessionStats,
} from "./sessionStats";

const day = (model: string, input: number): DayModel => ({
  date: "2026-10-01",
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: ["cs"],
});

function makeStats(overrides?: Partial<SessionStats>): SessionStats {
  return {
    startedAt: "2026-10-01T10:00:00Z",
    lastPromptAt: "2026-10-01T10:30:00Z",
    lastTurnDurationMs: 65_000,
    lastTurnEndedAt: "2026-10-01T10:31:05Z",
    latestModel: "claude-sonnet-5",
    latestContextTokens: 50_000,
    days: [day("claude-sonnet-5", 1_000_000)],
    ...overrides,
  };
}

const NOW = Date.parse("2026-10-01T11:00:00Z");

describe("readSessionStats", () => {
  beforeEach(() => mockInvoke.mockReset());

  it("reads locally without a host", () => {
    void readSessionStats("cs-1", undefined, "v1");
    expect(mockInvoke).toHaveBeenCalledWith("read_local_session_stats", { sessionId: "cs-1", knownVersion: "v1", configDir: null });
  });

  it("reads over SSH for a remote host", () => {
    void readSessionStats("cs-1", "box", undefined);
    expect(mockInvoke).toHaveBeenCalledWith("read_remote_session_stats", {
      host: "box",
      sessionId: "cs-1",
      knownVersion: undefined,
      configDir: null,
    });
  });
});

describe("statsSessionId", () => {
  const session: Session = { sessionId: "s", kind: "agent", status: "idle", claudeSessionId: "cs" };

  it("returns the Claude session id for a Claude agent pane", () => {
    expect(statsSessionId(session, "claude")).toBe("cs");
  });

  it("ignores other agents, whose panes also carry a claudeSessionId", () => {
    expect(statsSessionId(session, "pi")).toBeUndefined();
  });

  it("ignores non-agent panes", () => {
    expect(statsSessionId({ ...session, kind: "terminal" }, "claude")).toBeUndefined();
  });
});

describe("contextWindowFor", () => {
  it("defaults to 200K", () => {
    expect(contextWindowFor("claude-sonnet-5", 10)).toBe(200_000);
  });

  it("uses 1M for an explicit [1m] model", () => {
    expect(contextWindowFor("claude-sonnet-5[1m]", 10)).toBe(1_000_000);
  });

  it("uses 1M for an upper-case [1M] suffix", () => {
    expect(contextWindowFor("sonnet[1M]", 10)).toBe(1_000_000);
  });

  it("stays at 200K for a context exactly at the default window", () => {
    expect(contextWindowFor("claude-sonnet-5", 200_000)).toBe(200_000);
  });

  it("infers 1M once the context exceeds the default window", () => {
    expect(contextWindowFor("claude-sonnet-5", 200_001)).toBe(1_000_000);
  });
});

describe("contextTone", () => {
  it.each([
    [10, "neutral"],
    [80, "warning"],
    [95, "danger"],
  ] as const)("%d%% is %s", (pct, tone) => {
    expect(contextTone(pct)).toBe(tone);
  });
});

describe("fmtDuration", () => {
  it.each([
    [0, "0s"],
    [59_999, "59s"],
    [65_000, "1m 05s"],
    [3_900_000, "1h 05m"],
    [27 * 3_600_000, "1d 3h"],
  ])("%d ms is %s", (ms, out) => {
    expect(fmtDuration(ms)).toBe(out);
  });
});

describe("summarizeSessionStats", () => {
  it("derives elapsed, last turn, tokens, cost and context fill", () => {
    const s = summarizeSessionStats(makeStats(), NOW, false);
    expect(s.elapsedMs).toBe(3_600_000);
    expect(s.lastTurnMs).toBe(65_000);
    expect(s.currentTurnMs).toBeNull();
    expect(s.tokens).toBe(1_000_000);
    expect(s.cost.total).toBeCloseTo(3);
    expect(s.context).toEqual({ tokens: 50_000, window: 200_000, pct: 25, estimated: true });
  });

  it("reports the in-progress turn while working with a prompt newer than the last turn end", () => {
    const s = summarizeSessionStats(makeStats({ lastPromptAt: "2026-10-01T10:59:30Z" }), NOW, true);
    expect(s.currentTurnMs).toBe(30_000);
  });

  it("reports a running first turn that has no recorded end yet", () => {
    const s = summarizeSessionStats(makeStats({ lastTurnEndedAt: null, lastTurnDurationMs: null }), NOW, true);
    expect(s.currentTurnMs).toBe(30 * 60_000);
  });

  it("ignores an open prompt when the pane is not working (interrupted turn)", () => {
    const s = summarizeSessionStats(makeStats({ lastPromptAt: "2026-10-01T10:59:30Z" }), NOW, false);
    expect(s.currentTurnMs).toBeNull();
  });

  it("has no current turn while working if the last prompt already finished", () => {
    expect(summarizeSessionStats(makeStats(), NOW, true).currentTurnMs).toBeNull();
  });

  it("leaves time and context empty when the transcript lacks them", () => {
    const s = summarizeSessionStats(
      makeStats({ startedAt: null, lastPromptAt: null, latestContextTokens: null, latestModel: null }),
      NOW,
      true,
    );
    expect(s.elapsedMs).toBeNull();
    expect(s.currentTurnMs).toBeNull();
    expect(s.context).toBeNull();
  });

  it("treats an unparseable start timestamp as unknown", () => {
    expect(summarizeSessionStats(makeStats({ startedAt: "garbage" }), NOW, false).elapsedMs).toBeNull();
  });

  it("caps context fill at 100%", () => {
    const s = summarizeSessionStats(makeStats({ latestModel: null, latestContextTokens: 2_000_000 }), NOW, false);
    expect(s.context?.pct).toBe(100);
  });
});

describe("formatted parts", () => {
  it("compact parts lead with context then cost", () => {
    expect(compactStatsParts(summarizeSessionStats(makeStats(), NOW, false))).toEqual(["ctx 25%", "$3.00"]);
  });

  it("compact parts drop context when unknown and label unpriced cost", () => {
    const s = summarizeSessionStats(makeStats({ latestContextTokens: null, days: [day("mystery", 5)] }), NOW, false);
    expect(compactStatsParts(s)).toEqual(["unpriced"]);
  });

  it("status bar parts show the last turn at rest", () => {
    expect(statusBarStatsParts(summarizeSessionStats(makeStats(), NOW, false))).toEqual([
      "ctx 25%",
      "1.0M tok",
      "$3.00",
      "last turn 1m 05s",
      "age 1h 00m",
    ]);
  });

  it("status bar parts show the running turn while working", () => {
    const s = summarizeSessionStats(makeStats({ lastPromptAt: "2026-10-01T10:59:30Z" }), NOW, true);
    expect(statusBarStatsParts(s)).toContain("turn 30s");
  });

  it("status bar parts omit turn, age and context when unknown", () => {
    const s = summarizeSessionStats(
      makeStats({ startedAt: null, lastTurnDurationMs: null, latestContextTokens: null }),
      NOW,
      false,
    );
    expect(statusBarStatsParts(s)).toEqual(["1.0M tok", "$3.00"]);
  });

  it("breakdown lists every known stat", () => {
    const s = summarizeSessionStats(makeStats({ lastPromptAt: "2026-10-01T10:59:30Z" }), NOW, true);
    expect(statsBreakdown(s).map((r) => r.label)).toEqual([
      "Context",
      "Tokens",
      "Est. cost",
      "Current turn",
      "Last turn",
      "Session age",
      "Model",
    ]);
    expect(statsBreakdown(s)[0].value).toBe("25% (50.0K / 200.0K est.)");
  });

  it("does not mark the window as an estimate for an explicit [1m] model", () => {
    const s = summarizeSessionStats(makeStats({ latestModel: "claude-sonnet-5[1m]" }), NOW, false);
    expect(s.context?.estimated).toBe(false);
    expect(statsBreakdown(s)[0].value).toBe("5% (50.0K / 1.0M)");
  });

  it("breakdown names unpriced models and skips unknown rows", () => {
    const s = summarizeSessionStats(
      makeStats({
        startedAt: null,
        lastTurnDurationMs: null,
        latestContextTokens: null,
        latestModel: null,
        days: [day("mystery", 5)],
      }),
      NOW,
      false,
    );
    expect(statsBreakdown(s)).toEqual([
      { label: "Tokens", value: "5" },
      { label: "Est. cost", value: "unpriced (mystery)" },
    ]);
  });

  it("breakdown text joins label/value pairs", () => {
    const s = summarizeSessionStats(
      makeStats({ latestContextTokens: null, startedAt: null, lastTurnDurationMs: null, latestModel: null }),
      NOW,
      false,
    );
    expect(statsBreakdownText(s, " | ")).toBe("Tokens: 1.0M | Est. cost: $3.00");
  });
});
