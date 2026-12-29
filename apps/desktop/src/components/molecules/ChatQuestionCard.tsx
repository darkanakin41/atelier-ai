import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ChatAnswer, ChatQuestions } from "@/lib/chat";
import { revealHiddenCharacters } from "@/lib/hiddenCharacters";

type Props = {
  agent: string;
  request: ChatQuestions;
  onAnswer: (answer: ChatAnswer) => void;
};

type Draft = { picked: string[]; other: string };

function answerOf({ picked, other }: Draft): string[] {
  return [...picked, other.trim()].filter(Boolean);
}

export function ChatQuestionCard({ agent, request, onAnswer }: Props) {
  const baseId = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() => request.questions.map(() => ({ picked: [], other: "" })));
  const answers = drafts.map(answerOf);
  const isComplete = answers.every((a, i) => a.length > 0 || !request.questions[i].required);

  const change = (index: number, next: Draft) => setDrafts(drafts.map((d, i) => (i === index ? next : d)));

  return (
    <form
      aria-label={`${agent} has a question`}
      className="flex max-h-96 flex-col gap-3 overflow-y-auto rounded-md border border-signal-amber/40 bg-signal-amber/10 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (isComplete) onAnswer({ type: "answers", answers });
      }}
    >
      {request.intro && <p className="text-sm break-words whitespace-pre-wrap text-foreground select-text">{revealHiddenCharacters(request.intro)}</p>}
      {request.questions.map(({ question, options, multiSelect, required, custom }, index) => {
        const draft = drafts[index];
        const name = `${baseId}-${index}`;
        return (
          <fieldset key={name} className="m-0 flex flex-col gap-1 border-0 p-0">
            <legend className="mb-1 text-sm font-medium text-foreground">{question}{!required && <span className="font-normal text-muted-foreground"> (optional)</span>}</legend>
            {options.map(({ label, description }, i) => (
              <label key={label} htmlFor={`${name}-${i}`} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-1">
                <input
                  id={`${name}-${i}`}
                  name={name}
                  aria-label={label}
                  type={multiSelect ? "checkbox" : "radio"}
                  className="mt-1"
                  checked={draft.picked.includes(label)}
                  onChange={(e) => {
                    if (!multiSelect) change(index, { picked: [label], other: "" });
                    else change(index, { ...draft, picked: e.target.checked ? [...draft.picked, label] : draft.picked.filter((p) => p !== label) });
                  }}
                />
                <span className="flex flex-col">
                  <span className="text-foreground">{label}</span>
                  {description && description !== label && <span className="text-xs text-muted-foreground">{description}</span>}
                </span>
              </label>
            ))}
            {custom && (
              <Input
                id={`${name}-other`}
                aria-label={`Other answer: ${question}`}
                placeholder="Other answer"
                value={draft.other}
                onChange={(e) => change(index, { picked: multiSelect ? draft.picked : [], other: e.target.value })}
              />
            )}
          </fieldset>
        );
      })}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={!isComplete}>Answer</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onAnswer({ type: "deny" })}>Skip</Button>
      </div>
    </form>
  );
}
