import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  local: "Local",
  plugin: "Plugin",
};

const TONES: Record<Badge, ChipTone> = {
  local: "info",
  plugin: "muted",
};

export function SkillBadge({ badge, pluginName }: { badge: Badge; pluginName?: string }) {
  const showsPluginName = badge === "plugin" && !!pluginName;
  const label = showsPluginName ? pluginName : LABELS[badge];
  return (
    <Chip
      tone={TONES[badge]}
      className={cn("min-w-0 shrink font-mono", showsPluginName ? "normal-case" : "uppercase tracking-[0.12em]")}
    >
      <TruncatedText value={label} />
    </Chip>
  );
}
