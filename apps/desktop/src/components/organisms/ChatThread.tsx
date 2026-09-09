import { useEffect, useRef } from "react";
import { useChatMessages } from "@/store/chatMessages";
import { groupChatMessages } from "@/lib/chatMessageGrouping";
import { ChatMessageBubble } from "@/components/molecules/ChatMessageBubble";
import { ToolCallCard } from "@/components/molecules/ToolCallCard";
import { StatusDot } from "@/components/atoms/StatusDot";

type Props = { sessionId: string; working?: boolean };

/** The chat-mode thread — renders this session's persisted transcript as
 * bubbles + tool-call cards, auto-scrolling to the newest message. */
export function ChatThread({ sessionId, working }: Props) {
  // Subscribed directly (rather than via chatMessagesFor, a plain getter) so
  // a new record recorded elsewhere (useChatSession's onEvent handler)
  // re-renders this list. The store itself is newest-first (see
  // chatMessages.ts) — reversed here for chronological, oldest-first display.
  const newestFirst = useChatMessages((s) => s.messages[sessionId]) ?? [];
  const chronological = [...newestFirst].reverse();
  const items = groupChatMessages(chronological);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // jsdom (unit tests) doesn't implement scrollIntoView at all.
    bottomRef.current?.scrollIntoView?.({ block: "end" });
  }, [items.length, working]);

  if (items.length === 0 && !working) {
    return (
      <div className="flex flex-1 items-center justify-center text-micro text-subtle-foreground">
        Send a message to start this conversation in chat mode.
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
      {items.map((item) => {
        switch (item.type) {
          case "bubble":
            return <ChatMessageBubble key={item.record.id} record={item.record} />;
          case "tool":
            return <ToolCallCard key={item.toolUse.id} toolUse={item.toolUse} result={item.result} />;
          case "system":
            // A raw system/init or final-result event has no user-facing
            // content — not worth a thread row (still in the persisted
            // store and the console.debug log in useChatSession.ts).
            return null;
          case "notice":
            // A client-synthesized status line (turn stopped by the user, or
            // one that exited non-zero) — plain text, not the "unknown"
            // fallback's raw-JSON dump, since there's no raw CLI event here
            // to be honest about; `record.text` already is the whole story.
            return (
              <div key={item.record.id} className="text-center font-mono text-micro text-subtle-foreground">
                {item.record.text}
              </div>
            );
          case "unknown":
            // An event this app's parser didn't recognize — rendered
            // (rather than silently dropped like "system" above) because
            // silently dropping an unrecognized shape is exactly what made
            // an early version of this feature look like nothing was
            // happening when the event schema didn't match what was
            // assumed. Visible-but-quiet beats invisible.
            return (
              <div key={item.record.id} className="max-w-[70%] rounded-md border border-dashed border-border px-2 py-1 font-mono text-micro text-subtle-foreground">
                unrecognized event: <pre className="inline whitespace-pre-wrap break-words">{JSON.stringify(item.record.raw)}</pre>
              </div>
            );
          default:
            return null;
        }
      })}
      {working && (
        <div className="flex items-center gap-2 font-mono text-micro text-subtle-foreground">
          <StatusDot tone="pulse" animate label="Claude is working" />
          Claude is working…
        </div>
      )}
      <div ref={bottomRef} />
    </div>
  );
}
