import { cn } from "@/lib/utils";

export type SettingsScope = "machine" | "synced" | "connection";

const SCOPE_LABEL: Record<SettingsScope, string> = {
  machine: "This machine",
  synced: "Synced",
  connection: "Connection",
};

const SCOPE_PILL_CLASS: Record<SettingsScope, string> = {
  machine: "border-muted-foreground/25 text-muted-foreground/60",
  synced: "border-sky-400/40 text-sky-400/80",
  connection: "border-amber-400/40 text-amber-400/80",
};

export function SettingsSectionHeader({ title, scope }: { title: string; scope: SettingsScope }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="font-mono text-[10px] font-semibold tracking-[0.15em] text-foreground/70 uppercase">
        {title}
      </span>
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
