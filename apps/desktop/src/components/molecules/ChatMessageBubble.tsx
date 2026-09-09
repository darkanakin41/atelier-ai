import { cn } from "@/lib/utils";
import { Markdown } from "@/components/molecules/Markdown";
import type { ChatMessageRecord } from "@/lib/chatEvents";

type Props = { record: ChatMessageRecord };

/** One text turn (user or assistant) — a flat rectangle, not a rounded chat
 * bubble, to match Atelier's terminal-tool register rather than a generic
 * messaging-app look. A "thinking" record (extended-thinking reasoning,
 * always assistant-side) renders as a muted, unlabeled aside instead of a
 * normal Claude bubble — visible, but clearly secondary to the actual reply. */
export function ChatMessageBubble({ record }: Props) {
  if (record.kind === "thinking") {
    if (!record.text) return null; // a recognized-but-empty thinking block has nothing to show
    return (
      <div className="max-w-[70%] rounded-lg border border-dashed border-border/60 bg-transparent px-3 py-2 text-micro text-subtle-foreground italic">
        <span className="not-italic">✻ </span>
        {record.text}
      </div>
    );
  }

  const isUser = record.role === "user";
  return (
    <div className={cn("flex", isUser ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[70%] min-w-0", isUser && "text-right")}>
        <div className="mb-1 font-mono text-micro tracking-wide text-subtle-foreground uppercase">
          {isUser ? "You" : "Claude"}
        </div>
        <div
          className={cn(
            "rounded-lg border px-3 py-2 text-left",
            isUser
              ? "rounded-tr-sm border-primary/30 bg-primary/10"
              : "rounded-tl-sm border-border bg-card",
          )}
        >
          {record.text ? <Markdown>{record.text}</Markdown> : <span className="text-micro text-subtle-foreground">(empty)</span>}
        </div>
      </div>
    </div>
  );
}
