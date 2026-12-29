import { memo } from "react";
import { ChatToolEntry } from "@/components/molecules/ChatToolEntry";
import { Markdown } from "@/components/molecules/Markdown";
import type { ChatEntry } from "@/lib/chat";
import { cn } from "@/lib/utils";

export const ChatMessage = memo(function ChatMessage({ entry, agent }: { entry: ChatEntry; agent: string }) {
  switch (entry.kind) {
    case "user":
      return (
        <div className="ml-8 flex flex-col items-end gap-0.5 self-end">
          <span className="sr-only">You</span>
          <p className="rounded-lg border border-border bg-surface-1 px-3 py-2 text-sm break-words whitespace-pre-wrap text-foreground select-text">
            {entry.text}
          </p>
          {entry.waiting && <span className="text-xs text-subtle-foreground">{agent} reads this after its current step</span>}
        </div>
      );
    case "text":
      return (
        <div className="text-sm select-text">
          <span className="sr-only">{agent}</span>
          <Markdown>{entry.text}</Markdown>
        </div>
      );
    case "tool":
      return <ChatToolEntry entry={entry} />;
    case "notice":
      return (
        <p
          className={cn(
            "font-mono text-xs break-words whitespace-pre-wrap select-text",
            entry.tone === "danger" ? "text-destructive" : "text-subtle-foreground",
          )}
        >
          {entry.text}
        </p>
      );
  }
});
