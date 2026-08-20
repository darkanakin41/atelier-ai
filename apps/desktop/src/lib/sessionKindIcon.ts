import { Bot, SquareTerminal, Play, FileText, ScrollText, type LucideIcon } from "lucide-react";
import type { Session } from "./workspaceTypes";

const ICONS: Record<Session["kind"], LucideIcon> = {
  agent: Bot,
  terminal: SquareTerminal,
  script: Play,
  file: FileText,
  log: ScrollText,
};

export function sessionKindIcon(kind: Session["kind"]): LucideIcon {
  return ICONS[kind];
}

const LABELS: Record<Session["kind"], string> = {
  agent: "Agent session",
  terminal: "Terminal",
  script: "Script",
  file: "File",
  log: "Log",
};

export function sessionKindLabel(kind: Session["kind"]): string {
  return LABELS[kind];
}
