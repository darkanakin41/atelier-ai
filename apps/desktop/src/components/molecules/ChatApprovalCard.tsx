import { useEffect, useLayoutEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { hasTimeToRead } from "@/lib/attentionApproval";
import type { ChatAnswer, ChatApproval } from "@/lib/chat";
import { isHeldKeyRepeat } from "@/lib/heldKey";
import { revealHiddenCharacters } from "@/lib/hiddenCharacters";
import { paneFocusWrapperSelector } from "@/lib/paneFocusRegistry";
import { scrollUnread } from "@/lib/scrollUnread";
import { attentionOptionFromEvent } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

type Props = {
  agent: string;
  sessionId: string;
  request: ChatApproval;
  /** The pane is on screen, so the user can read the request. */
  visible: boolean;
  onAnswer: (answer: ChatAnswer) => void;
};

export function ChatApprovalCard({ agent, sessionId, request, visible, onAnswer }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLElement>(null);
  const shownAtRef = useRef(0);
  useLayoutEffect(() => {
    shownAtRef.current = performance.now();
  }, [request.id, visible]);

  const isPlan = request.tool === "ExitPlanMode";
  const options: { label: string; answer: ChatAnswer }[] = [
    { label: isPlan ? "Approve plan" : "Allow", answer: { type: "allow", remember: false } },
    ...(request.remember ? [{ label: "Always allow", answer: { type: "allow", remember: true } as const }] : []),
    { label: isPlan ? "Keep planning" : "Deny", answer: { type: "deny" } },
  ];

  const answer = (choice: ChatAnswer) => {
    if (!hasTimeToRead(shownAtRef.current)) return;
    if (choice.type === "allow" && textRef.current && boxRef.current && scrollUnread(textRef.current, boxRef.current)) {
      toast("There is more to read", { description: "Read the request to its end, then answer." });
      return;
    }
    onAnswer(choice);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const option = attentionOptionFromEvent(e);
      if (option === null || !document.querySelector(paneFocusWrapperSelector(sessionId))?.contains(document.activeElement)) return;
      e.preventDefault();
      if (!isHeldKeyRepeat(e) && options[option - 1]) answer(options[option - 1].answer);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });

  return (
    <div role="region" aria-label={`${agent} needs your approval`} className="flex flex-col gap-2 rounded-md border border-signal-amber/40 bg-signal-amber/10 p-2">
      <div className="flex items-center gap-2 text-xs">
        <span className={cn(ATTENTION_BUTTON_CLASSES, "shrink-0 rounded-sm px-1.5 py-px")}>{isPlan ? "Plan" : request.tool}</span>
        <span className="min-w-0 flex-1 break-words text-foreground">{request.summary}</span>
        {request.subagent && <span className="shrink-0 text-muted-foreground">from a subagent</span>}
      </div>
      {request.detail && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be reachable by keyboard
        <div ref={boxRef} tabIndex={0} role="group" aria-label="Full request" className="max-h-64 overflow-y-auto rounded-sm bg-background/60 px-2 py-1 focus-ring">
          <code ref={textRef} className="block font-mono text-xs break-words whitespace-pre-wrap text-foreground select-text">
            {revealHiddenCharacters(request.detail)}
          </code>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Your answer">
        {options.map(({ label, answer: choice }, i) => (
          <Button
            // A new button for each request, so a click meant for one never lands on the next.
            key={`${request.id}:${label}`}
            size="sm"
            variant={choice.type === "deny" ? "destructive" : "outline"}
            aria-keyshortcuts={`Alt+${i + 1}`}
            title={`Alt+${i + 1}`}
            onKeyDown={(e) => { if (e.key === "Enter" && isHeldKeyRepeat(e.nativeEvent)) e.preventDefault(); }}
            onClick={() => answer(choice)}
          >
            {label}
          </Button>
        ))}
      </div>
      {request.remember && (
        <p className="text-xs break-words text-muted-foreground">
          Always allow adds: <span className="font-mono">{revealHiddenCharacters(request.remember)}</span>
        </p>
      )}
    </div>
  );
}
