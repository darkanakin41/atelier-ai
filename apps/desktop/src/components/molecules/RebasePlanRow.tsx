import { ChevronDown, ChevronUp } from "lucide-react";
import type { RebaseAction } from "@/lib/gitRebase";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  hash: string;
  message: string;
  action: RebaseAction;
  index: number;
  total: number;
  disabled?: boolean;
  onActionChange: (action: RebaseAction) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
};

const ACTIONS: RebaseAction[] = ["pick", "squash", "fixup", "drop"];

/** One commit in a rebase plan: its action (pick/squash/fixup/drop) and reorder controls. */
export function RebasePlanRow({ hash, message, action, index, total, disabled, onActionChange, onMoveUp, onMoveDown }: Props) {
  const selectId = `rebase-plan-action-${hash}`;

  return (
    <div
      className={cn(
        "flex items-center gap-1.5 rounded border border-border/60 px-1.5 py-1",
        action === "drop" && "opacity-50",
      )}
    >
      <div className="flex flex-col">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || index === 0}
          onClick={onMoveUp}
          aria-label={`Move commit ${hash.slice(0, 7)} up`}
        >
          <ChevronUp className="size-3" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={disabled || index === total - 1}
          onClick={onMoveDown}
          aria-label={`Move commit ${hash.slice(0, 7)} down`}
        >
          <ChevronDown className="size-3" />
        </Button>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-mono text-micro text-subtle-foreground">{hash.slice(0, 7)}</span>
        <span className="truncate font-mono text-micro text-foreground">{message}</span>
      </div>
      <label htmlFor={selectId} className="sr-only">
        Action for commit {hash.slice(0, 7)}
      </label>
      <select
        id={selectId}
        value={action}
        disabled={disabled}
        onChange={(e) => onActionChange(e.target.value as RebaseAction)}
        className="rounded border border-border/60 bg-transparent px-1 py-0.5 font-mono text-micro text-foreground disabled:opacity-60"
      >
        {ACTIONS.map((a) => (
          <option key={a} value={a}>
            {a}
          </option>
        ))}
      </select>
    </div>
  );
}
