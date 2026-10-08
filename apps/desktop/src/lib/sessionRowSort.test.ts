import { describe, it, expect } from "vitest";
import { compareRows } from "./sessionRowSort";
import type { SessionRow } from "@/lib/usage";

const baseRow: SessionRow = {
  sessionId: "s1",
  workspaceLabel: "Alpha",
  accountLabel: "Work",
  accountLabelSource: "managed",
  machineLabel: "This machine",
  models: ["claude-sonnet-4-6"],
  totals: { inputTokens: 100, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 2 },
  cost: { total: 1, hasUnpriced: false, unpricedModels: [] },
  lastActive: "2026-05-30",
  days: [],
  subagentCount: 0,
  subagentTokens: 0,
};

const row = (patch: Partial<SessionRow>): SessionRow => ({ ...baseRow, ...patch });

describe("compareRows", () => {
  it("sorts by workspaceLabel", () => {
    const a = row({ workspaceLabel: "Alpha" });
    const b = row({ workspaceLabel: "Zeta" });
    expect(compareRows(a, b, "workspaceLabel")).toBeLessThan(0);
    expect(compareRows(b, a, "workspaceLabel")).toBeGreaterThan(0);
    expect(compareRows(a, a, "workspaceLabel")).toBe(0);
  });

  it("sorts by accountLabel", () => {
    const a = row({ accountLabel: "Home" });
    const b = row({ accountLabel: "Work" });
    expect(compareRows(a, b, "accountLabel")).toBeLessThan(0);
    expect(compareRows(b, a, "accountLabel")).toBeGreaterThan(0);
    expect(compareRows(a, a, "accountLabel")).toBe(0);
  });

  it("sorts by tokens", () => {
    const a = row({ totals: { ...baseRow.totals, inputTokens: 100 } });
    const b = row({ totals: { ...baseRow.totals, inputTokens: 500 } });
    expect(compareRows(a, b, "tokens")).toBeLessThan(0);
    expect(compareRows(b, a, "tokens")).toBeGreaterThan(0);
    expect(compareRows(a, a, "tokens")).toBe(0);
  });

  it("sorts by cost", () => {
    const a = row({ cost: { total: 1, hasUnpriced: false, unpricedModels: [] } });
    const b = row({ cost: { total: 9, hasUnpriced: false, unpricedModels: [] } });
    expect(compareRows(a, b, "cost")).toBeLessThan(0);
    expect(compareRows(b, a, "cost")).toBeGreaterThan(0);
    expect(compareRows(a, a, "cost")).toBe(0);
  });

  it("sorts by messages", () => {
    const a = row({ totals: { ...baseRow.totals, messages: 2 } });
    const b = row({ totals: { ...baseRow.totals, messages: 8 } });
    expect(compareRows(a, b, "messages")).toBeLessThan(0);
    expect(compareRows(b, a, "messages")).toBeGreaterThan(0);
    expect(compareRows(a, a, "messages")).toBe(0);
  });

  it("sorts by lastActive", () => {
    const a = row({ lastActive: "2026-01-01" });
    const b = row({ lastActive: "2026-12-31" });
    expect(compareRows(a, b, "lastActive")).toBeLessThan(0);
    expect(compareRows(b, a, "lastActive")).toBeGreaterThan(0);
    expect(compareRows(a, a, "lastActive")).toBe(0);
  });
});
