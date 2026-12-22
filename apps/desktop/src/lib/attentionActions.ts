import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type AttentionActionDescriptor = {
  key: string;
  label: string;
  hint?: string;
  meta?: string;
  icon: LucideIcon;
  onClick?: () => void;
  disabled?: boolean;
  primary?: boolean;
};

const ACTION_BASE =
  "flex min-h-8 items-center gap-2 rounded-md border px-2 font-mono text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40";

export function attentionActionClass(primary?: boolean): string {
  return cn(
    ACTION_BASE,
    primary
      ? "border-signal-amber/40 bg-signal-amber/15 text-signal-amber hover:bg-signal-amber/25"
      : "border-border text-muted-foreground hover:bg-surface-1 hover:text-foreground",
  );
}

export function formatKeystroke(keystroke: string): string {
  return keystroke.replace(/\r/g, "↵");
}
