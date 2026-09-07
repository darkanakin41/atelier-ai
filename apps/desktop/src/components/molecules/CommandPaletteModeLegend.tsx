import { PREFIX_HINTS, type PrefixMode } from "@/lib/commandPalettePrefixModes";
import { cn } from "@/lib/utils";

// Files and scripts modes both need an active workspace to do anything
// (see CommandPalette's own gating of "/" and the npmScripts fetch) — the
// legend dims their hints rather than advertising an affordance that's
// currently a no-op.
const WORKSPACE_SCOPED_MODES: ReadonlySet<Exclude<PrefixMode, null>> = new Set(["files", "scripts"]);

type Props = {
  activeMode: PrefixMode;
  workspaceAvailable: boolean;
};

export function CommandPaletteModeLegend({ activeMode, workspaceAvailable }: Props) {
  return (
    <div
      role="group"
      aria-label="Search prefixes"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-2"
    >
      {PREFIX_HINTS.map(({ prefix, mode, label }) => {
        const isActive = activeMode === mode;
        const isDisabled = WORKSPACE_SCOPED_MODES.has(mode) && !workspaceAvailable;
        return (
          <span
            key={prefix}
            aria-disabled={isDisabled}
            className={cn(
              "flex items-center gap-1 text-micro",
              isActive ? "text-foreground" : isDisabled ? "text-faint-foreground" : "text-subtle-foreground",
            )}
          >
            <kbd
              className="rounded-md border border-border bg-surface-1 px-1 font-mono text-micro"
              style={isActive ? { color: "var(--primary)" } : undefined}
            >
              {prefix}
            </kbd>
            {label}
          </span>
        );
      })}
    </div>
  );
}
