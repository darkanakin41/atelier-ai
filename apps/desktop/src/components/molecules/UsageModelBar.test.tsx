import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageModelBar } from "./UsageModelBar";

const totals = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 };

describe("UsageModelBar", () => {
  it("shows the tier label, tokens, cost and percentage of account tokens", () => {
    render(<UsageModelBar model="claude-sonnet-4-6" totals={totals} accountTokens={2_000_000} />);
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText("1.0M")).toBeInTheDocument();
    expect(screen.getByText("$3.00")).toBeInTheDocument();
    expect(screen.getByText("50%")).toBeInTheDocument();
  });

  it("shows an em dash for unpriced models and the raw id", () => {
    render(<UsageModelBar model="mystery-model" totals={totals} accountTokens={1_000_000} />);
    expect(screen.getByText("mystery-model")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("100%")).toBeInTheDocument();
  });
});
