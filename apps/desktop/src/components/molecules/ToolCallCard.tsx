import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import type { ChatMessageRecord } from "@/lib/chatEvents";

type Props = {
  toolUse: ChatMessageRecord;
  result?: ChatMessageRecord;
};

// Best-effort extraction of "the one path/command this tool call is about",
// for the collapsed header — falls back to nothing rather than guessing
// wrong across tools whose input shape this doesn't recognize.
function toolTarget(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const obj = input as Record<string, unknown>;
  const candidate = obj.file_path ?? obj.path ?? obj.command ?? obj.pattern ?? obj.url;
  return typeof candidate === "string" ? candidate : undefined;
}

/** One tool_use/tool_result pair, collapsed by default — the chat-mode
 * equivalent of the terminal's own tool-invocation lines, folded into a
 * single card instead of two separate stream-json events. */
export function ToolCallCard({ toolUse, result }: Props) {
  const [expanded, setExpanded] = useState(false);
  const target = toolTarget(toolUse.toolInput);
  const running = !result;
  const isError = result?.isError;

  return (
    <div className="max-w-[70%] overflow-hidden rounded-lg border border-border bg-card/70">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-1.5 font-mono text-micro hover:bg-surface-1"
      >
        <span
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-sm text-[9px] font-bold",
            isError ? "bg-destructive/20 text-destructive" : "bg-primary/15 text-primary",
          )}
        >
          {toolUse.toolName?.[0] ?? "?"}
        </span>
        <span className="text-foreground">{toolUse.toolName ?? "Tool"}</span>
        {target && <TruncatedText value={target} className="min-w-0 flex-1 text-subtle-foreground" />}
        {!target && <span className="flex-1" />}
        {running && <span className="shrink-0 text-subtle-foreground">running…</span>}
        {isError && <span className="shrink-0 text-destructive">error</span>}
        <ChevronRight className={cn("size-3 shrink-0 text-subtle-foreground transition-transform", expanded && "rotate-90")} />
      </button>
      {expanded && (
        <div className="border-t border-border px-3 py-2 font-mono text-micro">
          {toolUse.toolInput !== undefined && (
            <pre className="overflow-x-auto whitespace-pre-wrap break-words text-subtle-foreground">
              {JSON.stringify(toolUse.toolInput, null, 2)}
            </pre>
          )}
          {result?.text && (
            <pre
              className={cn(
                "mt-2 overflow-x-auto whitespace-pre-wrap break-words border-t border-border pt-2",
                isError ? "text-destructive" : "text-foreground",
              )}
            >
              {result.text}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
