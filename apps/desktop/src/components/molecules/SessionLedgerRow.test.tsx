import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { SessionLedgerRow } from "./SessionLedgerRow";
import type { SessionRow } from "@/lib/usage";

const day = (date: string, model: string, input: number) => ({
  date,
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: ["s1"],
});

const baseRow: SessionRow = {
  sessionId: "s1",
  workspaceLabel: "Frontend",
  accountLabel: "Work",
  accountLabelSource: "managed",
  machineLabel: "This machine",
  models: ["claude-sonnet-4-6"],
  totals: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 3 },
  cost: { total: 3, hasUnpriced: false, unpricedModels: [] },
  lastActive: "2026-05-30",
  days: [day("2026-05-30", "claude-sonnet-4-6", 1_000_000)],
  subagentCount: 0,
  subagentTokens: 0,
};

function renderRow(
  row: SessionRow,
  shareOfCost = 1,
  plan: "subscription" | "apiCredits" = "apiCredits",
  onOpenWorkspaceLabel?: (label: string) => void,
) {
  return renderWithTooltip(
    <table>
      <tbody>
        <SessionLedgerRow row={row} shareOfCost={shareOfCost} plan={plan} onOpenWorkspaceLabel={onOpenWorkspaceLabel} />
      </tbody>
    </table>,
  );
}

describe("SessionLedgerRow", () => {
  it("renders workspace, account, machine, model badge, tokens, cost, messages and last active", () => {
    renderRow(baseRow);
    expect(screen.getByText("Frontend")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText("1.0M")).toBeInTheDocument();
    expect(screen.getByText("$3.00")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("2026-05-30")).toBeInTheDocument();
  });

  it("shows an 'unpriced model' indicator instead of a dollar figure, with a tooltip naming it", async () => {
    renderRow({
      ...baseRow,
      models: ["mystery-model"],
      cost: { total: 0, hasUnpriced: true, unpricedModels: ["mystery-model"] },
    });
    expect(screen.getByText("unpriced model")).toBeInTheDocument();
    expect(screen.queryByText(/^\$/)).not.toBeInTheDocument();
    await userEvent.hover(screen.getByText("unpriced model"));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent("Unpriced: mystery-model");
  });

  it("appends a '(host default)' suffix when the account label fell through to the machine email", () => {
    renderRow({ ...baseRow, accountLabel: "dev@machine.local", accountLabelSource: "machine" });
    expect(screen.getByText("dev@machine.local")).toBeInTheDocument();
    expect(screen.getByText("(host default)")).toBeInTheDocument();
  });

  it("does not append a host-default suffix for a managed account", () => {
    renderRow(baseRow);
    expect(screen.queryByText("(host default)")).not.toBeInTheDocument();
  });

  it("notes the subagents folded into the row with their tokens", () => {
    renderRow({ ...baseRow, subagentCount: 3, subagentTokens: 250_000 });
    expect(screen.getByText("incl. 3 subagents · 250.0K")).toBeInTheDocument();
  });

  it("uses the singular for one subagent and shows nothing without any", () => {
    const { unmount } = renderRow({ ...baseRow, subagentCount: 1, subagentTokens: 10 });
    expect(screen.getByText("incl. 1 subagent · 10")).toBeInTheDocument();
    unmount();
    renderRow(baseRow);
    expect(screen.queryByText(/subagent/)).not.toBeInTheDocument();
  });

  it("draws a cost-share bar proportional to shareOfCost", () => {
    renderRow(baseRow, 0.42);
    expect(screen.getByTestId("cost-share-bar").style.width).toBe("42%");
  });

  it("is collapsed by default and expands on click to show a per-day/model breakdown", () => {
    renderRow({
      ...baseRow,
      days: [day("2026-05-29", "claude-opus-4-8", 500_000), day("2026-05-30", "claude-sonnet-4-6", 1_000_000)],
    });
    expect(screen.queryByText("2026-05-29")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Frontend"));
    expect(screen.getByText("2026-05-29")).toBeInTheDocument();
    expect(screen.getByText(/Opus 4.8/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("Frontend"));
    expect(screen.queryByText("2026-05-29")).not.toBeInTheDocument();
  });

  it("shows an 'API value' caption under a priced cost on the subscription plan", () => {
    renderRow(baseRow, 1, "subscription");
    expect(screen.getByText("API value")).toBeInTheDocument();
  });

  it("omits the 'API value' caption on the apiCredits plan", () => {
    renderRow(baseRow, 1, "apiCredits");
    expect(screen.queryByText("API value")).not.toBeInTheDocument();
  });

  it("opens the row's workspace from its icon button without expanding the row", () => {
    const onOpenWorkspaceLabel = vi.fn();
    renderRow(
      { ...baseRow, days: [day("2026-05-29", "claude-opus-4-8", 10), day("2026-05-30", "claude-sonnet-4-6", 20)] },
      1,
      "apiCredits",
      onOpenWorkspaceLabel,
    );
    const button = screen.getByRole("button", { name: "Open workspace Frontend" });

    fireEvent.click(button);

    expect(onOpenWorkspaceLabel).toHaveBeenCalledWith("Frontend");
    expect(screen.queryByText("2026-05-29")).not.toBeInTheDocument();
  });

  it("hides the open-workspace button without a callback or for an unattributed row", () => {
    const { unmount } = renderRow(baseRow);
    expect(screen.queryByRole("button", { name: /Open workspace/ })).not.toBeInTheDocument();
    unmount();

    renderRow({ ...baseRow, workspaceLabel: "Unattributed" }, 1, "apiCredits", vi.fn());
    expect(screen.queryByRole("button", { name: /Open workspace/ })).not.toBeInTheDocument();
  });
});
