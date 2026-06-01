import { cn } from "@/lib/utils";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  available: "Available",
  installed: "Installed",
  update: "Update",
  local: "Local",
};

const STYLES: Record<Badge, string> = {
  available: "text-muted-foreground/60 border-border",
  installed: "text-emerald-400/80 border-emerald-500/30",
  update: "text-amber-400/80 border-amber-500/30",
  local: "text-sky-400/80 border-sky-500/30",
};

export function SkillBadge({ badge }: { badge: Badge }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em]",
        STYLES[badge],
      )}
    >
      {LABELS[badge]}
    </span>
  );
}
