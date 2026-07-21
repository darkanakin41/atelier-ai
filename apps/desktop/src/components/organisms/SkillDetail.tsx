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
        className="flex items-center gap-1 px-3 py-2 font-mono text-[10px] text-muted-foreground/60 hover:text-foreground"
      >
        <ChevronLeft className="size-3" /> back
      </button>

      <div className="px-4">
        <h3 className="font-mono text-[13px] text-foreground">{skill.name}</h3>
        {skill.description && (
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground/60">{skill.description}</p>
        )}
      </div>

      <ConsoleCard className="mt-3 px-4 font-mono text-[10px]">
        {serverAvailable && (
          <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
            <span className="text-muted-foreground/50">Server</span>
            <span>{skill.server?.present ? "✓ available" : "✗ absent"}</span>
          </div>
        )}
        <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
          <span className="text-muted-foreground/50">User ~/</span>
          <span>{statusLabel(skill.user, serverHash)}</span>
        </div>
        <div className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
          <span className="text-muted-foreground/50">Project ./</span>
          <span>{statusLabel(skill.project, serverHash)}</span>
        </div>
      </ConsoleCard>

      <div className="flex flex-col gap-2 p-4">
        {skill.server?.present && (["user", "project"] as Scope[]).map((scope) => {
          const loc = scope === "user" ? skill.user : skill.project;
          if (!loc?.present) {
            return (
              <button key={scope} type="button" onClick={() => onInstall(scope)}
                className="rounded-sm border border-border bg-card/50 px-3 py-2 text-left font-mono text-[10px] hover:bg-muted/40">
                Install to {scope}
              </button>
            );
          }
          if (serverHash != null && loc.hash !== serverHash) {
            return (
              <button key={scope} type="button" onClick={() => onUpdate(scope)}
                className="rounded-sm border border-amber-500/30 bg-card/50 px-3 py-2 text-left font-mono text-[10px] text-amber-400/80 hover:bg-muted/40">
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
            className="rounded-sm border border-border bg-card/50 px-3 py-2 text-left font-mono text-[10px] hover:bg-muted/40 disabled:opacity-30"
          >
            Upload to server
          </button>
        )}
      </div>
    </div>
  );
}
