import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageAccountCard } from "./UsageAccountCard";
import type { DayModel } from "@/lib/usage";

const days: DayModel[] = [
  {
    date: "2026-05-30",
    model: "claude-sonnet-4-6",
    totals: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 2 },
    sessionIds: ["s1", "s2"],
  },
];

describe("UsageAccountCard", () => {
  it("shows the email, session and message counts", () => {
    render(<UsageAccountCard email="x@y.z" days={days} />);
    expect(screen.getByText("x@y.z")).toBeInTheDocument();
    expect(screen.getByText(/2 sessions/i)).toBeInTheDocument();
    expect(screen.getByText(/2 messages/i)).toBeInTheDocument();
  });

  it("renders a per-model bar inline (no expand) plus the cache stat", () => {
    render(<UsageAccountCard email="x@y.z" days={days} />);
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText(/cache/i)).toBeInTheDocument();
  });
});
