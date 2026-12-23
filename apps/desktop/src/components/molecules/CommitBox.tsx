import { useState, type FormEvent } from "react";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Props = {
  disabled: boolean;
  /** Paths to commit that also have unstaged changes. */
  partlyStaged?: string[];
  onCommit: (summary: string, body?: string) => Promise<void>;
};

function partlyStagedWarning(paths: string[]): string | null {
  if (paths.length === 0) return null;
  const files = paths.length === 1 ? `${paths[0]} also has` : `${paths.length} files to commit also have`;
  return `${files} unstaged changes, which this commit leaves out.`;
}

export function CommitBox({ disabled, partlyStaged = [], onCommit }: Props) {
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [committing, setCommitting] = useState(false);

  const canSubmit = !disabled && !committing && summary.trim().length > 0;
  let commitDisabledReason: string | null = null;
  if (disabled) commitDisabledReason = "Stage changes to commit";
  else if (!committing) commitDisabledReason = "Write a commit summary";

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setCommitting(true);
    onCommit(summary.trim(), body.trim() || undefined)
      .then(() => {
        setSummary("");
        setBody("");
      })
      .catch(() => {})
      .finally(() => setCommitting(false));
  };

  return (
    <form onSubmit={handleSubmit} className="flex shrink-0 flex-col gap-1.5 rounded-md border border-border bg-surface-1 p-2">
      <label htmlFor="commit-summary" className="sr-only">
        Commit summary
      </label>
      <Input
        id="commit-summary"
        placeholder={disabled ? "Stage changes to commit" : "Summary"}
        value={summary}
        onChange={(e) => setSummary(e.target.value)}
        disabled={disabled || committing}
      />
      <label htmlFor="commit-body" className="sr-only">
        Commit body (optional)
      </label>
      <Textarea
        id="commit-body"
        placeholder="Description (optional)"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={disabled || committing}
        className="min-h-12 text-xs"
      />
      <div className="flex items-end justify-end gap-2">
        <p role="status" className="min-w-0 flex-1 break-words text-xs text-signal-amber empty:hidden">
          {partlyStagedWarning(partlyStaged)}
        </p>
        <ButtonWithReason
          type="submit"
          size="sm"
          disabled={!canSubmit}
          disabledReason={commitDisabledReason}
          containerClassName="shrink-0 items-end"
        >
          {committing ? "Committing…" : "Commit"}
        </ButtonWithReason>
      </div>
    </form>
  );
}
