import { ChevronLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import type { MergedSkill } from "@/lib/mergeSkills";

type Scope = "user" | "project";

type Props = {
  skill: MergedSkill;
  serverAvailable: boolean;
  onBack: () => void;
  onInstall: (scope: Scope) => void;
  onUpdate: (scope: Scope) => void;
  onUpload: (scope: Scope) => void;
};

function statusLabel(loc: { present: boolean; hash: string | null } | undefined, serverHash: string | null | undefined) {
  if (!loc?.present) return "✗ not installed";
  if (serverHash != null && loc.hash !== serverHash) return "⚠ differs";
  return "✓ installed";
}

export function SkillDetail({ skill, serverAvailable, onBack, onInstall, onUpdate, onUpload }: Props) {
  const serverHash = skill.server?.hash ?? null;
  const localScope: Scope | null = skill.project?.present ? "project" : skill.user?.present ? "user" : null;

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 px-3 py-2 font-mono text-[10px] text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-3" /> back
      </button>

      <div className="px-4">
        <h3 className="font-mono text-[13px] text-foreground">{skill.name}</h3>
        {skill.description && (
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{skill.description}</p>
        )}
      </div>

      <ConsoleCard className="mt-3 px-4 font-mono text-[10px]">
        {serverAvailable && (
          <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
            <span className="text-subtle-foreground">Server</span>
            <span>{skill.server?.present ? "✓ available" : "✗ absent"}</span>
          </div>
        )}
        <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
          <span className="text-subtle-foreground">User ~/</span>
          <span>{statusLabel(skill.user, serverHash)}</span>
        </div>
        <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
          <span className="text-subtle-foreground">Project ./</span>
          <span>{statusLabel(skill.project, serverHash)}</span>
        </div>
      </ConsoleCard>

      <div className="flex flex-col gap-2 p-4">
        {skill.server?.present && (["user", "project"] as Scope[]).map((scope) => {
          const loc = scope === "user" ? skill.user : skill.project;
          if (!loc?.present) {
            return (
              <button key={scope} type="button" onClick={() => onInstall(scope)}
                className="rounded-sm border border-border bg-surface-1 px-3 py-2 text-left font-mono text-[10px] hover:bg-surface-2">
                Install to {scope}
              </button>
            );
          }
          if (serverHash != null && loc.hash !== serverHash) {
            return (
              <button key={scope} type="button" onClick={() => onUpdate(scope)}
                className="rounded-sm border border-signal-amber/30 bg-surface-1 px-3 py-2 text-left font-mono text-[10px] text-signal-amber hover:bg-surface-2">
                Update {scope}
              </button>
            );
          }
          return null;
        })}

        {serverAvailable && (
          <button
            type="button"
            disabled={skill.server?.present || !localScope}
            onClick={() => localScope && onUpload(localScope)}
            className="rounded-sm border border-border bg-surface-1 px-3 py-2 text-left font-mono text-[10px] hover:bg-surface-2 disabled:opacity-30"
          >
            Upload to server
          </button>
        )}
      </div>
    </div>
  );
}
