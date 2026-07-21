import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SessionLedgerRow } from "./SessionLedgerRow";
import type { SessionRow } from "@/lib/usage";

const baseRow: SessionRow = {
  sessionId: "s1",
  workspaceLabel: "Frontend",
  accountLabel: "Work",
  models: ["claude-sonnet-4-6"],
  totals: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 3 },
  cost: { total: 3, hasUnpriced: false },
  lastActive: "2026-05-30",
};

function renderRow(row: SessionRow) {
  return render(
    <table>
      <tbody>
        <SessionLedgerRow row={row} />
      </tbody>
    </table>,
  );
}

describe("SessionLedgerRow", () => {
  it("renders workspace, account, model badge, tokens, cost, messages and last active", () => {
    renderRow(baseRow);
    expect(screen.getByText("Frontend")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText("1.0M")).toBeInTheDocument();
    expect(screen.getByText("$3.00")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("2026-05-30")).toBeInTheDocument();
  });

  it("shows a no-pricing indicator instead of a dollar figure for an unpriced model", () => {
    renderRow({ ...baseRow, models: ["mystery-model"], cost: { total: 0, hasUnpriced: true } });
    expect(screen.getByText("no pricing")).toBeInTheDocument();
    expect(screen.queryByText(/^\$/)).not.toBeInTheDocument();
  });
});
