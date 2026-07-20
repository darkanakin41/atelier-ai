import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useUsageWarning } from "./useUsageWarning";

const day = (date: string, input: number) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: ["s"],
});

const TODAY = new Date().toISOString().slice(0, 10);
const RECENTLY = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);

describe("useUsageWarning", () => {
  it("starts with no warning before the fetch resolves", () => {
    invoke.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useUsageWarning());
    expect(result.current.level).toBe("none");
  });

  it("surfaces a warning once local usage crosses the threshold", async () => {
    invoke.mockResolvedValue({ days: [day(RECENTLY, 100), day(TODAY, 90)] });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("warning"));
  });

  it("stays at no warning when usage is well under the threshold", async () => {
    invoke.mockResolvedValue({ days: [day(RECENTLY, 100), day(TODAY, 10)] });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("none");
  });

  it("does not throw and stays at no warning when the read fails", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("none");
  });
});
