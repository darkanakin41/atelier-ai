import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";

export type SettingsScope = "machine" | "synced";

const SCOPE_LABEL: Record<SettingsScope, string> = {
  machine: "This machine",
  synced: "Synced",
};

const SCOPE_PILL_CLASS: Record<SettingsScope, string> = {
  machine: "border-faint-foreground text-muted-foreground",
  synced: "border-sky/40 text-sky",
};

export function SettingsSectionHeader({ title, scope }: { title: string; scope: SettingsScope }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <Eyebrow size="md" className="font-semibold text-foreground">
        {title}
      </Eyebrow>
      <span
        className={cn(
          "rounded-full border px-1.5 py-0.5 font-mono text-[8px] font-medium tracking-[0.1em] uppercase",
          SCOPE_PILL_CLASS[scope],
        )}
      >
        {SCOPE_LABEL[scope]}
      </span>
    </div>
  );
}
