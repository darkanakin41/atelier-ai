import { useId, useRef, useState, type FormEvent } from "react";
import { AlignLeft } from "lucide-react";
import { PushButton } from "@/components/molecules/PushButton";
import { TooltipIconButton } from "@/components/molecules/TooltipIconButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { commitDrafts, EMPTY_COMMIT_DRAFT, type CommitDraft } from "@/lib/commitDrafts";
import { plural } from "@/lib/machineList";

type Props = {
  /** Names the workspace and root the message is for. */
  draftKey: string;
  /** Nothing is staged. */
  disabled: boolean;
  /** Paths to commit that also have unstaged changes. */
  partlyStaged?: string[];
  /** Without it, nothing can be committed from here and `hint` says so. */
  onCommit?: (summary: string, body?: string) => Promise<void>;
  hint?: string;
  /** Commits to push, `"unknown"` when they cannot be counted, 0 when there are none. */
  unpushed?: number | "unknown";
  /** The branch that those commits are on. */
  branch?: string | null;
  /** The summary of the last commit made here, while it is still the news. */
  committedSummary?: string | null;
  onPush?: () => Promise<void>;
};

function partlyStagedWarning(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const files = paths.length === 1 ? `${paths[0]} also has` : `${paths.length} files to commit also have`;
  return `${files} unstaged changes, which this commit leaves out.`;
}

function pushLabel(unpushed: number | "unknown"): string {
  return unpushed === "unknown" ? "Push" : `Push ${plural(unpushed, "commit")}`;
}

export function CommitBox({ draftKey, disabled, partlyStaged = [], onCommit, hint: noCommitHint, unpushed = 0, branch = null, committedSummary = null, onPush }: Props) {
  const [draft, setDraft] = useState(() => commitDrafts.get(draftKey) ?? EMPTY_COMMIT_DRAFT);
  const [bodyOpen, setBodyOpen] = useState(draft.body !== "");
  const [committing, setCommitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const reasonId = useId();

  const updateDraft = (next: CommitDraft) => {
    commitDrafts.set(draftKey, next);
    setDraft(next);
  };

  const offersPush = !!onPush && (disabled || !onCommit) && !committing && unpushed !== 0;
  const showsStatus = offersPush || !onCommit;
  const canSubmit = !!onCommit && !disabled && !committing && draft.summary.trim().length > 0;
  const hint = disabled ? "Stage changes to commit" : "Write a commit summary";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !onCommit) return;
    const summary = draft.summary.trim();
    setCommitting(true);
    onCommit(summary, draft.body.trim() || undefined)
      .then(() => {
        commitDrafts.delete(draftKey);
        setDraft(EMPTY_COMMIT_DRAFT);
        setBodyOpen(false);
        // The field and button that had the focus go away. On the bar, a second Enter does nothing.
        const focused = document.activeElement;
        if (focused === document.body || barRef.current?.contains(focused)) barRef.current?.focus();
      })
      .catch(() => {})
      .finally(() => setCommitting(false));
  };

  const handlePush = () => {
    if (!onPush) return;
    setPushing(true);
    void onPush().finally(() => setPushing(false));
  };

  const pushStatus = !onCommit ? noCommitHint : committedSummary ? `Committed: ${committedSummary}` : "Nothing staged to commit.";

  return (
    <div
      ref={barRef}
      tabIndex={-1}
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border border-border bg-surface-1 p-2 outline-none"
    >
      <p
        role="status"
        title={showsStatus ? pushStatus : undefined}
        className={
          showsStatus
            ? "min-w-0 flex-1 truncate text-xs text-muted-foreground"
            : "basis-full break-words text-xs text-signal-amber empty:hidden"
        }
      >
        {showsStatus ? pushStatus : partlyStagedWarning(partlyStaged)}
      </p>
      {offersPush && (
        <PushButton key={`push ${branch}`} label={pushLabel(unpushed)} pushing={pushing} onPush={handlePush} />
      )}
      {!showsStatus && (
        <form key="commit" onSubmit={handleSubmit} className="flex min-w-0 basis-full flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <label htmlFor="commit-summary" className="sr-only">
              Commit summary
            </label>
            <Input
              id="commit-summary"
              placeholder={hint}
              value={draft.summary}
              onChange={(e) => updateDraft({ ...draft, summary: e.target.value })}
              disabled={disabled || committing}
              className="flex-1"
            />
            <TooltipIconButton
              icon={AlignLeft}
              label={bodyOpen ? "Hide description" : draft.body ? "Edit description" : "Add description"}
              size="lg"
              dot={!bodyOpen && draft.body !== ""}
              aria-expanded={bodyOpen}
              disabled={disabled || committing}
              onClick={() => setBodyOpen((open) => !open)}
            />
            <Button type="submit" size="sm" disabled={!canSubmit} aria-describedby={canSubmit || committing ? undefined : reasonId}>
              {committing ? "Committing…" : "Commit"}
            </Button>
            {!canSubmit && !committing && (
              <span id={reasonId} className="sr-only">
                {hint}
              </span>
            )}
          </div>
          {bodyOpen && (
            <>
              <label htmlFor="commit-body" className="sr-only">
                Commit body (optional)
              </label>
              <Textarea
                id="commit-body"
                placeholder="Description (optional)"
                value={draft.body}
                onChange={(e) => updateDraft({ ...draft, body: e.target.value })}
                disabled={disabled || committing}
                className="min-h-12 text-xs"
              />
            </>
          )}
        </form>
      )}
    </div>
  );
}
