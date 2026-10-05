import { useState, type FormEvent } from "react";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Props = {
  disabled: boolean;
  onCommit: (summary: string, body?: string) => Promise<void>;
};

export function CommitBox({ disabled, onCommit }: Props) {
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
      <ButtonWithReason
        type="submit"
        size="sm"
        disabled={!canSubmit}
        disabledReason={commitDisabledReason}
        containerClassName="items-end"
      >
        {committing ? "Committing…" : "Commit"}
      </ButtonWithReason>
    </form>
  );
}
