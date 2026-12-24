import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlignLeft } from "lucide-react";
import { TooltipIconButton } from "@/components/molecules/TooltipIconButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { commitDrafts, EMPTY_COMMIT_DRAFT, type CommitDraft } from "@/lib/commitDrafts";

// Longer than the slowest double-click setting, so the second click of one on
// Commit cannot land on the Push button that takes its place.
export const PUSH_ARM_DELAY_MS = 1000;

type Props = {
  /** Names the workspace and root the message is for. */
  draftKey: string;
  /** Nothing is staged. */
  disabled: boolean;
  /** Paths to commit that also have unstaged changes. */
  partlyStaged?: string[];
  onCommit: (summary: string, body?: string) => Promise<void>;
  /** Commits to push, `"unknown"` when they cannot be counted, 0 when there are none. */
  unpushed?: number | "unknown";
  onPush?: () => Promise<void>;
};

function partlyStagedWarning(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const files = paths.length === 1 ? `${paths[0]} also has` : `${paths.length} files to commit also have`;
  return `${files} unstaged changes, which this commit leaves out.`;
}

function pushLabel(unpushed: number | "unknown"): string {
  if (unpushed === "unknown") return "Push";
  return `Push ${unpushed} commit${unpushed === 1 ? "" : "s"}`;
}

export function CommitBox({ draftKey, disabled, partlyStaged = [], onCommit, unpushed = 0, onPush }: Props) {
  const [draft, setDraft] = useState(() => commitDrafts.get(draftKey) ?? EMPTY_COMMIT_DRAFT);
  const [bodyOpen, setBodyOpen] = useState(draft.body !== "");
  const [committing, setCommitting] = useState(false);
  const [committedSummary, setCommittedSummary] = useState<string | null>(null);
  const [pushing, setPushing] = useState(false);
  const [pushArmed, setPushArmed] = useState(true);
  const barRef = useRef<HTMLDivElement>(null);
  const reasonId = useId();

  useEffect(() => {
    if (pushArmed) return;
    const timer = setTimeout(() => setPushArmed(true), PUSH_ARM_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pushArmed]);

  const updateDraft = (next: CommitDraft) => {
    commitDrafts.set(draftKey, next);
    setDraft(next);
  };

  const offersPush = !!onPush && disabled && !committing && unpushed !== 0;
  const canSubmit = !disabled && !committing && draft.summary.trim().length > 0;
  const hint = disabled ? "Stage changes to commit" : "Write a commit summary";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const summary = draft.summary.trim();
    setCommitting(true);
    onCommit(summary, draft.body.trim() || undefined)
      .then(() => {
        commitDrafts.delete(draftKey);
        setDraft(EMPTY_COMMIT_DRAFT);
        setBodyOpen(false);
        setCommittedSummary(summary);
        setPushArmed(false);
        // The field and button that had the focus go away. On the bar, a second Enter does nothing.
        const focused = document.activeElement;
        if (focused === document.body || barRef.current?.contains(focused)) barRef.current?.focus();
      })
      .catch(() => {})
      .finally(() => setCommitting(false));
  };

  const handlePush = () => {
    if (!onPush || pushing || !pushArmed) return;
    setPushing(true);
    void onPush().finally(() => setPushing(false));
  };

  const pushStatus = committedSummary ? `Committed: ${committedSummary}` : "Nothing staged to commit.";

  return (
    <div
      ref={barRef}
      tabIndex={-1}
      className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-md border border-border bg-surface-1 p-2 outline-none"
    >
      <p
        role="status"
        title={offersPush ? pushStatus : undefined}
        className={
          offersPush
            ? "min-w-0 flex-1 truncate text-xs text-muted-foreground"
            : "basis-full break-words text-xs text-signal-amber empty:hidden"
        }
      >
        {offersPush ? pushStatus : partlyStagedWarning(partlyStaged)}
      </p>
      {offersPush ? (
        <Button key="push" type="button" size="sm" disabled={pushing || !pushArmed} onClick={handlePush}>
          {pushing ? "Pushing…" : pushLabel(unpushed)}
        </Button>
      ) : (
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
