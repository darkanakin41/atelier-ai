import { Chip, type ChipTone } from "@/components/atoms/Chip";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  available: "Available",
  installed: "Installed",
  update: "Update",
  local: "Local",
};

const TONES: Record<Badge, ChipTone> = {
  available: "neutral",
  installed: "success",
  update: "warning",
  local: "info",
};

export function SkillBadge({ badge }: { badge: Badge }) {
  return (
    <Chip tone={TONES[badge]} className="font-mono uppercase tracking-[0.12em]">
      {LABELS[badge]}
    </Chip>
  );
}
