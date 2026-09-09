import { Chip, type ChipTone } from "@/components/atoms/Chip";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  local: "Local",
  plugin: "Plugin",
};

const TONES: Record<Badge, ChipTone> = {
  local: "info",
  plugin: "muted",
};

export function SkillBadge({ badge }: { badge: Badge }) {
  return (
    <Chip tone={TONES[badge]} className="font-mono uppercase tracking-[0.12em]">
      {LABELS[badge]}
    </Chip>
  );
}
