import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  available: "Available",
  installed: "Installed",
  update: "Update",
  local: "Local",
};

const STYLES: Record<Badge, string> = {
  available: "text-muted-foreground border-border",
  installed: "text-pulse border-pulse/30",
  update: "text-signal-amber border-signal-amber/30",
  local: "text-sky border-sky/30",
};

export function SkillBadge({ badge }: { badge: Badge }) {
  return (
    <Eyebrow className={cn("shrink-0 rounded border px-1.5 py-0.5", STYLES[badge])}>
      {LABELS[badge]}
    </Eyebrow>
  );
}
