import type { AttentionQueueItem } from "./attentionQueue";

type HandoffItem = Pick<AttentionQueueItem, "workspaceName" | "projectName" | "host" | "agentLabel" | "sessionName" | "tool" | "command" | "summary" | "detail" | "options">;

export function buildAttentionHandoffPrompt(item: HandoffItem): string {
  const location = [item.workspaceName, item.projectName, item.host].filter(Boolean).join(" · ");
  const lines = [
    "You are taking over a session that is blocked on a human decision.",
    "",
    `Workspace: ${location}`,
    `Session: ${item.sessionName}${item.agentLabel ? ` (${item.agentLabel})` : ""}`,
    `Blocked on: ${item.tool ?? "permission"}${item.command ? ` — ${item.command}` : ""}`,
    `Reason: ${item.summary}`,
  ];
  if (item.detail && item.detail !== item.command) lines.push(`Detail: ${item.detail}`);
  if (item.options?.length) lines.push(`Options offered: ${item.options.join(" / ")}`);
  lines.push(
    "",
    "Do not redo work that is already done. Inspect the current diff and terminal state first, then continue from where the previous agent stopped.",
  );
  return lines.join("\n");
}
