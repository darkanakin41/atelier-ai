import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Flag, Maximize2, SquareTerminal } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { NewSessionSplitButton } from "@/components/molecules/NewSessionSplitButton";
import { StatusDot } from "@/components/atoms/StatusDot";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { statusDescription } from "@/lib/sessionStatus";
import { nextSessionIndex, sessionStripMeta } from "@/lib/sessionStrip";
import type { SessionStripItem } from "@/lib/sessionStrip";
import { cn } from "@/lib/utils";
import type { AgentId } from "@/lib/agents";

export type { SessionStripItem } from "@/lib/sessionStrip";

type Props = {
  items: SessionStripItem[];
  activeSessionId?: string;
  onSelect: (sessionId: string) => void;
  onNewAgent?: (agentId: AgentId) => void;
  defaultAgentId?: AgentId;
  onNewTerminal?: () => void;
  onOpenQueue?: () => void;
  attentionCount?: number;
  onToggleFullscreen?: () => void;
};

function itemAccessibleName(item: SessionStripItem): string {
  return [item.label, item.agentLabel, statusDescription(item.status), item.flagged ? "flagged" : null]
    .filter(Boolean)
    .join(", ");
}

export function SessionStrip({
  items,
  activeSessionId,
  onSelect,
  onNewAgent,
  defaultAgentId,
  onNewTerminal,
  onOpenQueue,
  attentionCount,
  onToggleFullscreen,
}: Props) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const setButtonRefs = useMemo(
    () =>
      Array.from({ length: items.length }, (_, i) => (el: HTMLButtonElement | null) => {
        buttonRefs.current[i] = el;
      }),
    [items.length],
  );
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);

  if (items.length === 0) return null;

  const activeIndex = items.findIndex((item) => item.sessionId === activeSessionId);
  const rovingIndex =
    focusedIndex !== null && focusedIndex < items.length ? focusedIndex : activeIndex >= 0 ? activeIndex : 0;

  const moveFocus = (to: number) => {
    setFocusedIndex(to);
    buttonRefs.current[to]?.focus();
  };

  const handleKeyDown = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;

    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = nextSessionIndex(index, items.length, 1);
        break;
      case "ArrowLeft":
        next = nextSessionIndex(index, items.length, -1);
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    moveFocus(next);
  };

  return (
    <div
      role="toolbar"
      aria-label="Sessions"
      data-testid="session-strip"
      className="@container flex h-[34px] shrink-0 items-center gap-1 border-b border-border/60 bg-background px-1.5"
    >
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
        {items.map((item, index) => {
          const isActive = item.sessionId === activeSessionId;
          const meta = sessionStripMeta(item);
          const metaIsContext = item.kind === "agent" && item.contextPercent !== undefined;
          return (
            <button
              key={item.sessionId}
              ref={setButtonRefs[index]}
              type="button"
              data-session-id={item.sessionId}
              data-status={item.status}
              data-active={isActive ? "true" : undefined}
              aria-pressed={isActive}
              aria-label={itemAccessibleName(item)}
              title={itemAccessibleName(item)}
              tabIndex={rovingIndex === index ? 0 : -1}
              onClick={() => onSelect(item.sessionId)}
              onFocus={() => setFocusedIndex(index)}
              onKeyDown={(event) => handleKeyDown(index, event)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm border-b border-transparent px-2 font-mono text-xs leading-none transition-colors",
                "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary",
                isActive
                  ? "bg-surface-2 text-foreground"
                  : "text-muted-foreground hover:bg-surface-1 hover:text-foreground",
                item.status === "blocked" &&
                  (isActive ? "text-signal-amber" : "bg-signal-amber-glow/60 text-signal-amber"),
              )}
            >
              <StatusDot status={item.status} size="sm" />
              <span className="max-w-40 truncate">{item.label}</span>
              {item.agentLabel && (
                <span className="hidden max-w-28 truncate text-subtle-foreground @md:inline">{item.agentLabel}</span>
              )}
              <span
                className={cn(
                  "shrink-0 text-subtle-foreground tabular-nums",
                  metaIsContext && "hidden @md:inline",
                )}
              >
                {meta}
              </span>
              {item.unread && <span aria-hidden="true" className="size-1 shrink-0 rounded-full bg-primary" />}
              {item.flagged && <Flag aria-hidden="true" className="size-2.5 shrink-0 text-signal-amber" />}
            </button>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        {attentionCount !== undefined && attentionCount > 0 && onOpenQueue && (
          <button
            type="button"
            data-testid="session-strip-attention"
            onClick={onOpenQueue}
            className={cn(
              "inline-flex h-6 shrink-0 items-center rounded-md px-2",
              ATTENTION_BUTTON_CLASSES,
            )}
          >
            {attentionCount} need you
          </button>
        )}
        {onNewAgent && defaultAgentId && <NewSessionSplitButton defaultAgentId={defaultAgentId} onNewSession={onNewAgent} />}
        {onNewTerminal && (
          <IconButton icon={SquareTerminal} label="New terminal" size="md" onClick={onNewTerminal} />
        )}
        {onToggleFullscreen && (
          <IconButton icon={Maximize2} label="Toggle fullscreen" size="md" onClick={onToggleFullscreen} />
        )}
      </div>
    </div>
  );
}
