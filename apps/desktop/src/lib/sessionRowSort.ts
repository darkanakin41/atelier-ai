import { totalTokens, type SessionRow } from "@/lib/usage";

export type SortKey = "workspaceLabel" | "accountLabel" | "tokens" | "cost" | "messages" | "lastActive";

export function compareRows(a: SessionRow, b: SessionRow, key: SortKey): number {
  switch (key) {
    case "workspaceLabel":
      return a.workspaceLabel.localeCompare(b.workspaceLabel);
    case "accountLabel":
      return a.accountLabel.localeCompare(b.accountLabel);
    case "tokens":
      return totalTokens(a.totals) - totalTokens(b.totals);
    case "cost":
      return a.cost.total - b.cost.total;
    case "messages":
      return a.totals.messages - b.totals.messages;
    case "lastActive":
      return a.lastActive.localeCompare(b.lastActive);
  }
}
