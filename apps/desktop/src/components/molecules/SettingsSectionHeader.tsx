import { cn } from "@/lib/utils";
import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { Eyebrow } from "@/components/atoms/Eyebrow";

export type SettingsScope = "machine" | "synced";

const SCOPE_LABEL: Record<SettingsScope, string> = {
  machine: "This machine",
  synced: "All workspaces",
};

const SCOPE_TONE: Record<SettingsScope, ChipTone> = {
  machine: "muted",
  synced: "info",
};

export function SettingsSectionHeader({ title, scope }: { title: string; scope: SettingsScope }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Eyebrow as="h2" size="md" className="font-semibold text-foreground">
        {title}
      </Eyebrow>
      <Chip
        tone={SCOPE_TONE[scope]}
        className={cn(
          "font-mono font-medium tracking-[0.1em] uppercase",
          scope === "machine" && "text-muted-foreground",
        )}
      >
        {SCOPE_LABEL[scope]}
      </Chip>
    </div>
  );
}
