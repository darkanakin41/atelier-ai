import { Bot, SquareTerminal, Eye, Play, Globe, FileText, ScrollText, type LucideIcon } from "lucide-react";
import type { Session } from "./workspaceTypes";

const ICONS: Record<Session["kind"], LucideIcon> = {
  agent: Bot,
  terminal: SquareTerminal,
  watch: Eye,
  script: Play,
  preview: Globe,
  file: FileText,
  log: ScrollText,
};

export function sessionKindIcon(kind: Session["kind"]): LucideIcon {
  return ICONS[kind];
}

const LABELS: Record<Session["kind"], string> = {
  agent: "Agent session",
  terminal: "Terminal",
  watch: "Watch",
  script: "Script",
  preview: "Preview",
  file: "File",
  log: "Log",
};

export function sessionKindLabel(kind: Session["kind"]): string {
  return LABELS[kind];
}
