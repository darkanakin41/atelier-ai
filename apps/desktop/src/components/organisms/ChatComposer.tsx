import { forwardRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, ListPlus, Square, X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { Button } from "@/components/ui/button";
import type { ChatDelivery, QueuedMessage } from "@/lib/chat";
import { consumeAppShortcut } from "@/lib/terminalInput";

type Props = {
  id: string;
  draft: string;
  working: boolean;
  disabled: boolean;
  queue: QueuedMessage[];
  status: string;
  agent: string;
  settings: ReactNode;
  onDraftChange: (draft: string) => void;
  onSend: (delivery: ChatDelivery) => void;
  onStop: () => void;
  onSendQueued: (messageId: string) => void;
  onRemoveQueued: (messageId: string) => void;
  onShortcut: (e: globalThis.KeyboardEvent) => boolean;
};

export const ChatComposer = forwardRef<HTMLTextAreaElement, Props>(function ChatComposer(
  { id, agent, draft, working, disabled, queue, status, settings, onDraftChange, onSend, onStop, onSendQueued, onRemoveQueued, onShortcut },
  ref,
) {
  const canSend = !disabled && draft.trim() !== "";

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also accepts a word in an input method (Japanese, Chinese, ...).
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      if (canSend && !e.repeat) onSend(e.ctrlKey || e.metaKey ? "afterTurn" : "now");
    } else if (e.key === "Escape" && working) {
      e.preventDefault();
      onStop();
    } else {
      // The app's shortcuts leave text fields alone, but this field takes the place of a terminal.
      consumeAppShortcut(e.nativeEvent, onShortcut);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      {queue.length > 0 && (
        <ul aria-label="Messages for after this turn" className="flex flex-col gap-1">
          {queue.map((message) => (
            <li key={message.id} className="flex items-center gap-2 rounded-md border border-dashed border-border px-2 py-0.5 text-xs">
              <span className="shrink-0 text-subtle-foreground">Next</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground" title={message.text}>{message.text}</span>
              <Button size="xs" variant="ghost" onClick={() => onSendQueued(message.id)}>Send now</Button>
              <IconButton icon={X} label="Remove from the queue" size="sm" onClick={() => onRemoveQueued(message.id)} />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1 rounded-lg border border-border bg-card p-2 focus-within:border-ring">
        <textarea
          ref={ref}
          id={`chat-composer-${id}`}
          aria-label={`Message ${agent}`}
          value={draft}
          rows={Math.min(10, Math.max(2, draft.split("\n").length))}
          placeholder={working ? `Add to what ${agent} is doing…` : `Message ${agent}…`}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className="w-full resize-none bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-subtle-foreground"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {settings}
          <span className="min-w-0 flex-1 truncate text-right text-xs text-subtle-foreground">{status}</span>
          {working && (
            <>
              <Button size="xs" variant="ghost" title="Stop (Esc)" onClick={onStop}>
                <Square /> Stop
              </Button>
              <Button size="xs" variant="ghost" title="Send after this turn (Ctrl+Enter)" disabled={!canSend} onClick={() => onSend("afterTurn")}>
                <ListPlus /> Queue
              </Button>
            </>
          )}
          <Button size="xs" title="Send (Enter)" disabled={!canSend} onClick={() => onSend("now")}>
            <ArrowUp /> Send
          </Button>
        </div>
      </div>
    </div>
  );
});
