import { useId, useRef, useState, type FormEvent } from "react";
import { SnippetText } from "@/components/atoms/SnippetText";
import { FormRow } from "@/components/molecules/FormRow";
import { InlineBanner } from "@/components/molecules/InlineBanner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isHeldKeyRepeat } from "@/lib/heldKey";
import { fillSnippet, snippetText, snippetVariables } from "@/lib/snippets";
import { useFocusReturn } from "@/lib/useFocusReturn";
import { READING_BRANCH, type SnippetRun } from "@/lib/useSnippetRun";
import { useSnippets } from "@/store/snippets";

type Props = {
  run: SnippetRun;
  onSubmit: (text: string, answers: ReadonlyMap<string, string>) => Promise<void>;
  onClose: () => void;
  /** Takes the focus when the control that opened the dialog is gone. */
  fallbackFocus: () => void;
};

export function SnippetFillDialog({ run: { snippet, automatic, readingBranch, agent, notice }, onSubmit, onClose, fallbackFocus }: Props) {
  const id = useId();
  const asked = snippetVariables(snippet.text).filter((name) => !automatic.has(name) && !(readingBranch && name === "branch"));
  const [suggested] = useState(() => useSnippets.getState().answers);
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const answers = new Map(asked.map((name) => [name, typed.get(name) ?? suggested.get(name) ?? ""]));
  const submittingRef = useRef(false);
  const submitRef = useRef<HTMLButtonElement>(null);
  const focusReturn = useFocusReturn(fallbackFocus);

  const complete = !readingBranch && [...answers.values()].every((value) => value.trim());
  const parts = fillSnippet(snippet.text, new Map([...automatic, ...[...answers].filter(([, value]) => value)]));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submittingRef.current || !complete) return;
    submittingRef.current = true;
    await onSubmit(snippetText(parts), answers);
    submittingRef.current = false;
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-lg"
        aria-describedby={notice ? `${id}-notice` : undefined}
        // The view behind also closes on Escape, once no dialog is left on screen.
        onEscapeKeyDown={(e) => e.stopPropagation()}
        // The Enter that chose the snippet can still be down.
        onKeyDown={(e) => { if (e.key === "Enter" && isHeldKeyRepeat(e.nativeEvent)) e.preventDefault(); }}
        onOpenAutoFocus={(e) => {
          if (asked.length > 0) return;
          e.preventDefault();
          submitRef.current?.focus();
        }}
        {...focusReturn}
      >
        <DialogHeader>
          <DialogTitle className="pr-8 leading-snug break-words">{snippet.name}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
          {notice && (
            <InlineBanner tone="attention" role="alert" className="rounded-md border">
              <span id={`${id}-notice`} className="text-xs">{notice}</span>
            </InlineBanner>
          )}
          {asked.map((name) => (
            <FormRow key={name} label={name} htmlFor={`${id}-${name}`}>
              <Input
                id={`${id}-${name}`}
                required
                autoComplete="off"
                value={answers.get(name)}
                onChange={(e) => setTyped(new Map(typed).set(name, e.target.value))}
                className="font-mono text-xs"
              />
            </FormRow>
          ))}
          <div role="group" aria-label="Text to insert">
            <SnippetText parts={parts} />
          </div>
          {readingBranch && <p role="status" className="text-xs text-muted-foreground">{READING_BRANCH}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" ref={submitRef} disabled={!complete}>
              {agent ? "Insert" : "Copy text"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
