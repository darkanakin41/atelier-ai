import { Check, Circle, FileText, Square, SquareCheck, SquareMinus, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { STAGE_ACTION_LABEL, STAGE_STATE_LABEL, type StageAction, type StageState } from "@/lib/gitDiff";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { Chip } from "@/components/atoms/Chip";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { IconButton } from "@/components/atoms/IconButton";
import { FilePath } from "@/components/atoms/FilePath";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { RowContextMenu } from "@/components/molecules/RowContextMenu";

// Read like a three-state checkbox, so the states differ by shape and not only by color.
const STAGE_STATE_ICONS = { staged: SquareCheck, "partly-staged": SquareMinus, unstaged: Square };

type Props = {
  path: string;
  status: string;
  selected: boolean;
  onSelect: () => void;
  onOpenFile?: () => void;
  added?: number;
  removed?: number;
  atLeast?: true;
  stageState?: StageState;
  stageAction?: StageAction;
  onToggleStage?: () => void;
  onDiscard?: () => void;
  reviewed?: boolean;
  onToggleReviewed?: () => void;
  /** For a list that shows committed work too. */
  notCommitted?: boolean;
  /** Set when agents in other worktrees change this file too. */
  shared?: { agents: number; overlaps: boolean };
};

export function DiffFileListItem({ path, status, selected, onSelect, onOpenFile, added, removed, atLeast, stageState = "unstaged", stageAction = "stage", onToggleStage, onDiscard, reviewed = false, onToggleReviewed, notCommitted = false, shared }: Props) {
  // The stage/unstage toggle is its own `<button>`, so it can't live inside
  // the row's select `<button>` (nesting interactive elements is invalid
  // HTML) — the divider lives on the wrapping div, while the select
  // button keeps the row/selected/hover styling it always had.
  const row = (
    <div className={cn("flex h-full w-full items-center", CONSOLE_ROW_DIVIDER)}>
      <button
        type="button"
        onClick={(e) => {
          if ((e.ctrlKey || e.metaKey) && onOpenFile) {
            onOpenFile();
            return;
          }
          onSelect();
        }}
        aria-current={selected || undefined}
        className={cn(
          "flex h-full min-w-0 flex-1 items-center gap-2.5 px-3 py-2 text-left transition-colors hover:bg-surface-2 hover:text-foreground",
          CONSOLE_ROW_TEXT,
          selected ? "bg-surface-2 text-foreground" : "text-muted-foreground",
          reviewed && "opacity-60",
        )}
      >
        <GitStatusChip status={status} />
        <FilePath path={path} className="flex-1" />
        {shared && (
          <Chip tone={shared.overlaps ? "warning" : "neutral"} className="min-h-0 py-0">
            {shared.agents} agents
          </Chip>
        )}
        {notCommitted && <Chip className="min-h-0 py-0 font-mono">not committed</Chip>}
        <DiffStatCounts added={added ?? 0} removed={removed ?? 0} atLeast={atLeast} className="shrink-0" />
      </button>
      {onToggleReviewed && (
        <IconButton
          icon={reviewed ? Check : Circle}
          label={reviewed ? `Mark ${path} unreviewed` : `Mark ${path} reviewed`}
          pressed={reviewed}
          size="sm"
          className="last:mr-1.5"
          onClick={onToggleReviewed}
        />
      )}
      {onToggleStage && (
        <IconButton
          icon={STAGE_STATE_ICONS[stageState]}
          label={`${STAGE_ACTION_LABEL[stageAction]} ${stageAction === "stage-rest" ? "of " : ""}${path}`}
          aria-description={STAGE_STATE_LABEL[stageState]}
          size="sm"
          className={cn("last:mr-1.5", stageState === "partly-staged" && "text-signal-amber")}
          onClick={onToggleStage}
        />
      )}
      {onDiscard && (
        <IconButton
          icon={Undo2}
          label={`Discard changes to ${path}`}
          size="sm"
          className="last:mr-1.5"
          onClick={onDiscard}
        />
      )}
    </div>
  );

  const actions = [
    ...(onOpenFile ? [{ label: "Open file", icon: FileText, onClick: onOpenFile }] : []),
    ...(onDiscard ? [{ label: "Discard changes", icon: Undo2, onClick: onDiscard }] : []),
  ];

  return (
    <RowContextMenu actions={actions}>
      {row}
    </RowContextMenu>
  );
}
