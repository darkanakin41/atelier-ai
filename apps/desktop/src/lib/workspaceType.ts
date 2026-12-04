import { formatRelativeTime } from "./time";

export function workspaceBaseLabel(type: "workbench" | "board", fallback: string): string {
  return type === "board" ? "Board" : fallback;
}

export function workspaceFolderLabel(type: "workbench" | "board", folder: string): string {
  return workspaceBaseLabel(type, folder);
}

export function workspaceSubtitle(
  type: "workbench" | "board",
  baseLabel: string,
  lastOpenedAt: number | null | undefined,
  sessionCount: number,
): string {
  const base = workspaceBaseLabel(type, baseLabel);
  const time = lastOpenedAt ? ` · ${formatRelativeTime(lastOpenedAt)}` : "";
  const sessions = type !== "board" && sessionCount > 0 ? ` · ${sessionCount} session${sessionCount === 1 ? "" : "s"}` : "";
  return `${base}${time}${sessions}`;
}
