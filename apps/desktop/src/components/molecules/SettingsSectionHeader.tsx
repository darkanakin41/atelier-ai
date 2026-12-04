import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";

export type SettingsScope = "machine" | "synced";

const SCOPE_LABEL: Record<SettingsScope, string> = {
  machine: "This machine",
  synced: "All machines",
};

const SCOPE_HINT: Record<SettingsScope, string> = {
  machine: "Saved on this machine only.",
  synced: "Kept for every machine you use.",
};

export function SettingsSectionHeader({ title, scope }: { title: string; scope: SettingsScope }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Eyebrow as="h2" size="md" className="font-semibold text-foreground">
        {title}
      </Eyebrow>
      <span
        title={SCOPE_HINT[scope]}
        className={cn(
          "shrink-0 font-mono text-xs",
          scope === "machine" ? "text-muted-foreground" : "text-subtle-foreground",
        )}
      >
        {SCOPE_LABEL[scope]}
      </span>
    </div>
  );
}
