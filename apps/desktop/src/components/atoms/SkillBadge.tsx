import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";
import { labelColor } from "@/lib/ticketColors";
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
      // A specific plugin gets a color auto-generated from its name (same
      // deterministic hash-to-hue helper this app already uses for GitLab
      // label chips) so several plugins' skills stay visually distinguishable
      // in a mixed list — the generic "Local"/"Plugin" badges stay on their
      // existing semantic tones, since there's no per-source name to color by.
      tone={showsPluginName ? "custom" : TONES[badge]}
      variant={showsPluginName ? "filled" : "outline"}
      style={showsPluginName ? labelColor(pluginName) : undefined}
      className={cn("min-w-0 shrink font-mono", showsPluginName ? "normal-case" : "uppercase tracking-[0.12em]")}
    >
      <TruncatedText value={label} />
    </Chip>
  );
}
