import { ChevronLeft, FileEdit, FolderOpen, TerminalSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { CONSOLE_ROW_DIVIDER } from "@/lib/consoleStyles";
import { Chip } from "@/components/atoms/Chip";
import { StatusDot } from "@/components/atoms/StatusDot";
import { LoadingState } from "@/components/atoms/LoadingState";
import { Markdown } from "@/components/molecules/Markdown";
import type { MergedSkill } from "@/lib/mergeSkills";

type Scope = "user" | "project" | "plugin";

type Props = {
  skill: MergedSkill;
  scope: Scope;
  content: string;
  contentStatus: "idle" | "loading" | "done" | "error";
  canOpenLocally: boolean;
  onBack: () => void;
  onOpenInEditor: () => void;
  onRevealInFolder: () => void;
  onInsertIntoTerminal: () => void;
};

const SCOPE_LABEL: Record<Scope, string> = { user: "User ~/", project: "Project ./", plugin: "Plugin" };

function locationRow(testId: string, label: string, present: boolean) {
  return (
    <div data-testid={testId} className={cn(CONSOLE_ROW_DIVIDER, "flex items-center justify-between py-2")}>
      <span className="text-subtle-foreground">{label}</span>
      <span className="flex items-center gap-1.5">
        <StatusDot tone={present ? "primary" : "amber"} label={present ? "installed" : "not installed"} />
        {present ? "Installed" : "Not installed"}
      </span>
    </div>
  );
}

export function SkillDetail({
  skill,
  scope,
  content,
  contentStatus,
  canOpenLocally,
  onBack,
  onOpenInEditor,
  onRevealInFolder,
  onInsertIntoTerminal,
}: Props) {
  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 px-3 py-2 font-mono text-micro text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-3" /> back
      </button>

      <div className="flex items-start justify-between gap-2 px-4">
        <div>
          <h2 className="text-base text-foreground">{skill.name}</h2>
          {skill.description && (
            <p className="mt-0.5 font-mono text-micro text-muted-foreground">{skill.description}</p>
          )}
        </div>
        <Chip data-testid="skill-scope" tone="info" className="mt-0.5 shrink-0 font-mono uppercase tracking-[0.1em]">
          {scope === "plugin" && skill.plugin?.source ? skill.plugin.source : SCOPE_LABEL[scope]}
        </Chip>
      </div>

      <ConsoleCard className="mt-3 px-4 font-mono text-micro">
        {locationRow("skill-loc-user", "User ~/", !!skill.user?.present)}
        {locationRow("skill-loc-project", "Project ./", !!skill.project?.present)}
        {locationRow("skill-loc-plugin", "Plugin", !!skill.plugin?.present)}
      </ConsoleCard>

      <div className="flex flex-col gap-2 p-4">
        <button
          type="button"
          onClick={onInsertIntoTerminal}
          className="flex items-center gap-1.5 rounded-sm border border-border bg-surface-1 px-3 py-2 text-left font-mono text-micro hover:bg-surface-2"
        >
          <TerminalSquare className="size-3 shrink-0" /> Insert /{skill.name} into terminal
        </button>
        {canOpenLocally && (
          <button
            type="button"
            onClick={onOpenInEditor}
            className="flex items-center gap-1.5 rounded-sm border border-border bg-surface-1 px-3 py-2 text-left font-mono text-micro hover:bg-surface-2"
          >
            <FileEdit className="size-3 shrink-0" /> Open in editor
          </button>
        )}
        {canOpenLocally && (
          <button
            type="button"
            onClick={onRevealInFolder}
            className="flex items-center gap-1.5 rounded-sm border border-border bg-surface-1 px-3 py-2 text-left font-mono text-micro hover:bg-surface-2"
          >
            <FolderOpen className="size-3 shrink-0" /> Reveal in folder
          </button>
        )}
      </div>

      <div className="px-4 pb-4">
        {contentStatus === "loading" ? (
          <LoadingState className="px-0" />
        ) : contentStatus === "error" ? (
          <p className="font-mono text-micro text-destructive">Couldn't load SKILL.md.</p>
        ) : content ? (
          <Markdown>{content}</Markdown>
        ) : (
          <p className="font-mono text-micro text-subtle-foreground">No SKILL.md in this skill.</p>
        )}
      </div>
    </div>
  );
}
