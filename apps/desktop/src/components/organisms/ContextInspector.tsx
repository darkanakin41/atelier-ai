import { useState } from "react";
import { FileCode2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useSessionContext } from "@/lib/useSessionContext";
import { ContextTurnRow } from "@/components/molecules/ContextTurnRow";
import { SkillBadge } from "@/components/atoms/SkillBadge";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { CONSOLE_HEADER_LABEL, CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  sessionId: string | undefined;
  cwd: string;
  claudeSessionId: string | undefined;
  skills: MergedSkill[];
  skillsStatus: "idle" | "loading" | "done" | "error";
};

const EMPTY_HINT = "px-3 py-2 font-mono text-[10px] text-muted-foreground/30";
const RECENT_TURNS_CAP = 5;

export function ContextInspector({ sessionId, cwd, claudeSessionId, skills, skillsStatus }: Props) {
  const { turns, files } = useSessionContext(sessionId, cwd, claudeSessionId);
  const [turnsExpanded, setTurnsExpanded] = useState(false);
  const hiddenTurnCount = Math.max(turns.length - RECENT_TURNS_CAP, 0);
  const visibleTurns = turnsExpanded || hiddenTurnCount === 0 ? turns : turns.slice(-RECENT_TURNS_CAP);
  // "Active" for this workspace means the skill is actually present on disk
  // (installed or a local-only skill) — a server-only "available" skill isn't
  // something this session can invoke yet.
  const activeSkills = skills.filter((s) => s.badge !== "available");

  if (!claudeSessionId) {
    return (
      <div className="flex flex-1 items-center justify-center px-4">
        <p className="text-center font-mono text-[10px] text-muted-foreground/30">
          No active agent session to inspect.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-y-auto px-3 pb-3 pt-2">
      <ConsoleCard as="section">
        <ConsoleCardHeader>
          <h3 className={CONSOLE_HEADER_LABEL}>Recent turns</h3>
        </ConsoleCardHeader>
        {turns.length === 0 ? (
          <p className={EMPTY_HINT}>No transcript turns yet.</p>
        ) : (
          <div className="flex flex-col">
            {hiddenTurnCount > 0 && (
              <button
                type="button"
                onClick={() => setTurnsExpanded((prev) => !prev)}
                className={cn("flex w-full items-center justify-center px-3 py-2 font-mono text-[9px] text-muted-foreground/50 hover:bg-muted/40", CONSOLE_ROW_DIVIDER)}
              >
                {turnsExpanded ? "Show less" : `Show ${hiddenTurnCount} more turn${hiddenTurnCount === 1 ? "" : "s"}`}
              </button>
            )}
            {visibleTurns.map((turn, i) => (
              <ContextTurnRow key={i} role={turn.role} text={turn.text} />
            ))}
          </div>
        )}
      </ConsoleCard>

      <ConsoleCard as="section" className="mt-3">
        <ConsoleCardHeader>
          <h3 className={CONSOLE_HEADER_LABEL}>Referenced files</h3>
        </ConsoleCardHeader>
        {files.length === 0 ? (
          <p className={EMPTY_HINT}>No files referenced yet.</p>
        ) : (
          <div className="flex flex-col">
            {files.map((f) => (
              <div
                key={f}
                className={cn("flex items-center gap-1.5 truncate px-3 py-2", CONSOLE_ROW_DIVIDER)}
              >
                <FileCode2 className="size-2.5 shrink-0 text-muted-foreground/40" />
                <span className="truncate font-mono text-[10px] text-foreground/70" title={f}>
                  {f}
                </span>
              </div>
            ))}
          </div>
        )}
      </ConsoleCard>

      <ConsoleCard as="section" className="mt-3">
        <ConsoleCardHeader>
          <h3 className={CONSOLE_HEADER_LABEL}>Active skills</h3>
        </ConsoleCardHeader>
        {skillsStatus === "loading" ? (
          <p className={EMPTY_HINT}>Loading…</p>
        ) : activeSkills.length === 0 ? (
          <p className={EMPTY_HINT}>No skills active for this workspace.</p>
        ) : (
          <div className="flex flex-col">
            {activeSkills.map((s) => (
              <div
                key={s.name}
                className={cn("flex items-center justify-between gap-2 px-3 py-2", CONSOLE_ROW_DIVIDER)}
              >
                <span className="truncate font-mono text-[10px] text-foreground/80">{s.name}</span>
                <SkillBadge badge={s.badge} />
              </div>
            ))}
          </div>
        )}
      </ConsoleCard>
    </div>
  );
}
