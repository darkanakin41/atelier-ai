import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Ban,
  BellOff,
  Check,
  Clock,
  ExternalLink,
  FileDiff,
  Flag,
  GitBranch,
  MessageSquare,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { IconButton } from "@/components/atoms/IconButton";
import { Kbd } from "@/components/atoms/Kbd";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";
import {
  formatWaiting,
  matchesAttentionFilter,
  nextIndex,
  type AttentionQueueFilter,
  type AttentionQueueItem,
  type AttentionQueueStats,
} from "@/lib/attentionQueue";
import { attentionApproval } from "@/lib/attentionApproval";

type Props = {
  items: AttentionQueueItem[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onOpen: (item: AttentionQueueItem) => void;
  onClose: () => void;
  onFlag?: (item: AttentionQueueItem) => void;
  onMute?: (item: AttentionQueueItem) => void;
  onApprove?: (item: AttentionQueueItem, keystroke: string) => void;
  onDeny?: (item: AttentionQueueItem) => void;
  onSnooze?: (item: AttentionQueueItem) => void;
  onHandoff?: (item: AttentionQueueItem) => void;
  onReview?: (item: AttentionQueueItem) => void;
  stats?: AttentionQueueStats;
};

const FILTERS: { id: AttentionQueueFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bash", label: "Bash" },
  { id: "edit", label: "Edit" },
  { id: "review", label: "Review" },
];

const DEFAULT_OPTIONS = ["Approve once", "Always allow", "Deny"];

const ACTION_BASE =
  "flex h-8 w-full items-center gap-2 rounded-md border px-2 font-mono text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40";

type ActionDescriptor = {
  key: string;
  label: string;
  hint: string;
  meta?: string;
  icon: LucideIcon;
  onClick?: () => void;
  disabled?: boolean;
  primary?: boolean;
};

function actionClass(primary?: boolean): string {
  return cn(
    ACTION_BASE,
    primary
      ? "border-signal-amber/40 bg-signal-amber/15 text-signal-amber hover:bg-signal-amber/25"
      : "border-border text-muted-foreground hover:bg-surface-1 hover:text-foreground",
  );
}

function formatKeystroke(keystroke: string): string {
  return keystroke.replace(/\r/g, "↵");
}

export function AttentionQueue({
  items,
  selectedIndex,
  onSelect,
  onOpen,
  onClose,
  onFlag,
  onMute,
  onApprove,
  onDeny,
  onSnooze,
  onHandoff,
  onReview,
  stats,
}: Props) {
  const [filter, setFilter] = useState<AttentionQueueFilter>("all");
  const [pendingApproval, setPendingApproval] = useState<{ sessionId: string; keystroke: string } | null>(null);

  const visibleRows = useMemo(
    () =>
      items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => matchesAttentionFilter(item, filter)),
    [items, filter],
  );

  const visibleSelectedIndex = visibleRows.findIndex((row) => row.index === selectedIndex);
  const activeVisibleIndex = visibleSelectedIndex >= 0 ? visibleSelectedIndex : 0;
  const active = visibleRows[activeVisibleIndex]?.item;

  const approval = active
    ? attentionApproval({
        tool: active.tool,
        command: active.command,
        options: active.options ?? [],
        summary: active.summary,
        detail: active.detail,
        capturedAt: 0,
      })
    : null;
  const approveKeystroke = approval?.kind === "approve" && onApprove ? approval.keystroke : null;
  const denyKeystroke = approval?.kind === "deny" && onDeny ? approval.keystroke : null;
  const safeKeystroke = approveKeystroke ?? denyKeystroke;
  const awaitingConfirm =
    approveKeystroke !== null &&
    pendingApproval?.sessionId === active?.sessionId &&
    pendingApproval.keystroke === approveKeystroke;

  useEffect(() => {
    setPendingApproval(null);
  }, [active?.sessionId]);

  const requestApproval = () => {
    if (!active || !approveKeystroke) return;
    setPendingApproval({ sessionId: active.sessionId, keystroke: approveKeystroke });
  };

  const confirmApproval = () => {
    if (!active || !approveKeystroke) return;
    onApprove?.(active, approveKeystroke);
    setPendingApproval(null);
  };

  const blockedCount = stats?.blocked ?? items.length;
  const machineCount = stats?.machines ?? new Set(items.map((item) => item.host ?? "local")).size;
  const position = visibleRows.length === 0 ? 0 : activeVisibleIndex + 1;
  const progress = visibleRows.length === 0 ? 0 : Math.round((position / visibleRows.length) * 100);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // Let a focused button handle its own Enter/Space activation.
      if (event.key === "Enter" && target?.closest("button")) return;

      const move = (delta: number) => {
        if (visibleRows.length === 0) return;
        const next = nextIndex(activeVisibleIndex, visibleRows.length, delta);
        onSelect(visibleRows[next].index);
      };

      switch (event.key) {
        case "j":
        case "ArrowDown":
          event.preventDefault();
          move(1);
          break;
        case "k":
        case "ArrowUp":
          event.preventDefault();
          move(-1);
          break;
        case "Enter":
          if (active) {
            event.preventDefault();
            onOpen(active);
          }
          break;
        case "Escape":
          event.preventDefault();
          if (awaitingConfirm) {
            setPendingApproval(null);
          } else {
            onClose();
          }
          break;
        case "f":
          if (active && onFlag) {
            event.preventDefault();
            onFlag(active);
          }
          break;
        case "v":
          if (active && onReview) {
            event.preventDefault();
            onReview(active);
          }
          break;
        case "m":
          if (active && onMute) {
            event.preventDefault();
            onMute(active);
          }
          break;
        case "s":
          if (active && onSnooze) {
            event.preventDefault();
            onSnooze(active);
          }
          break;
        case "h":
          if (active && onHandoff) {
            event.preventDefault();
            onHandoff(active);
          }
          break;
        case "a":
          if (active && approveKeystroke) {
            event.preventDefault();
            setPendingApproval({ sessionId: active.sessionId, keystroke: approveKeystroke });
          }
          break;
        case "d":
          if (active && denyKeystroke && onDeny) {
            event.preventDefault();
            onDeny(active);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, activeVisibleIndex, visibleRows, onSelect, onOpen, onClose, onFlag, onMute, onDeny, onReview, onSnooze, onHandoff, approveKeystroke, denyKeystroke, awaitingConfirm]);

  const decideActions: ActionDescriptor[] = active
    ? [
        ...(approveKeystroke
          ? [
              {
                key: "approve",
                label: awaitingConfirm ? "Confirm approve" : "Approve once",
                hint: "A",
                meta: formatKeystroke(approveKeystroke),
                icon: Check,
                onClick: awaitingConfirm ? confirmApproval : requestApproval,
                primary: true,
              },
            ]
          : []),
        ...(denyKeystroke && onDeny
          ? [{ key: "deny", label: "Deny", hint: "D", icon: Ban, onClick: () => onDeny(active) }]
          : []),
        { key: "open", label: "Open pane", hint: "⏎", icon: ExternalLink, onClick: () => onOpen(active), primary: !approveKeystroke },
        ...(onReview
          ? [{ key: "review", label: "Review changes", hint: "V", icon: FileDiff, onClick: () => onReview(active) }]
          : []),
        { key: "reply", label: "Reply in pane", hint: "R", icon: MessageSquare, onClick: () => onOpen(active) },
      ]
    : [];

  const laterActions: ActionDescriptor[] = active
    ? [
        ...(onSnooze ? [{ key: "snooze", label: "Snooze", hint: "S", icon: Clock, onClick: () => onSnooze(active) }] : []),
        ...(onFlag ? [{ key: "flag", label: active.flagged ? "Unflag" : "Flag", hint: "F", icon: Flag, onClick: () => onFlag(active) }] : []),
        ...(onHandoff ? [{ key: "handoff", label: "Handoff", hint: "H", icon: ArrowRight, onClick: () => onHandoff(active) }] : []),
        ...(onMute ? [{ key: "mute", label: active.muted ? "Unmute" : "Mute", hint: "M", icon: BellOff, onClick: () => onMute(active) }] : []),
      ]
    : [];

  const transcript = active?.transcript?.slice(-40) ?? [];
  const files = active?.files ?? [];
  const options = (active?.options?.length ? active.options : DEFAULT_OPTIONS).slice(0, 3);
  const commandLine = active?.command ?? active?.files?.[0]?.path;
  const location = active
    ? [active.workspaceName, active.host ?? "local", active.agentLabel ?? "agent"].join(" · ")
    : "";

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-foreground" data-testid="attention-queue">
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-signal-amber/30 bg-signal-amber/10 text-signal-amber">
          <Zap className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold leading-tight">Attention Queue</h1>
            <Chip tone="warning" variant="filled">
              {position} of {visibleRows.length}
            </Chip>
          </div>
          <p className="truncate font-mono text-xs text-subtle-foreground">
            Every session waiting on a human · all machines
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <div
            role="progressbar"
            aria-label="Queue progress"
            aria-valuemin={0}
            aria-valuemax={visibleRows.length}
            aria-valuenow={position}
            className="h-1 w-40 overflow-hidden rounded-full bg-surface-2"
          >
            <div className="h-full rounded-full bg-signal-amber" style={{ width: `${progress}%` }} />
          </div>
          <IconButton icon={X} label="Close attention queue" size="md" onClick={onClose} />
        </div>
      </header>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full border border-pulse/30 bg-pulse/10">
            <StatusDot tone="pulse" size="md" label="All clear" />
          </span>
          <p className="text-sm text-muted-foreground">
            {stats?.snoozed ? `All clear for now — ${stats.snoozed} snoozed.` : "All clear — nothing needs you."}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[300px] shrink-0 flex-col border-r border-border">
            <div className="shrink-0 border-b border-border px-3 py-3">
              <div className="flex items-baseline justify-between">
                <Eyebrow tone="section">Blocked</Eyebrow>
                <span className="font-mono text-xs tabular-nums text-signal-amber">{blockedCount}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1">
                {FILTERS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={filter === entry.id}
                    onClick={() => setFilter(entry.id)}
                    className={cn(
                      "h-6 rounded-full border px-2 font-mono text-micro transition-colors",
                      filter === entry.id
                        ? "border-signal-amber/40 bg-signal-amber/10 text-signal-amber"
                        : "border-border text-subtle-foreground hover:bg-surface-1 hover:text-foreground",
                    )}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              {visibleRows.length === 0 ? (
                <p className="px-3 py-6 font-mono text-xs text-subtle-foreground">No sessions match this filter.</p>
              ) : (
                visibleRows.map(({ item, index }) => {
                  const selected = item === active;
                  return (
                    <button
                      key={item.sessionId}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => onSelect(index)}
                      className={cn(
                        "flex w-full flex-col gap-1 border-l-2 px-3 py-2 text-left transition-colors",
                        selected
                          ? "border-signal-amber bg-signal-amber/10"
                          : "border-transparent hover:bg-surface-1",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <StatusDot tone="amber" label="Blocked" />
                        <TruncatedText value={item.sessionName} className="min-w-0 flex-1 font-mono text-xs font-medium" />
                        {item.tool && <Chip tone="warning">{item.tool}</Chip>}
                        <span className="shrink-0 font-mono text-micro tabular-nums text-subtle-foreground">
                          {formatWaiting(item.waitingMs)}
                        </span>
                      </span>
                      <TruncatedText
                        value={[item.workspaceName, item.host ?? "local", item.agentLabel ?? "agent"].join(" · ")}
                        className="pl-3.5 font-mono text-micro text-subtle-foreground"
                      />
                      <TruncatedText value={item.summary} className="pl-3.5 text-xs text-muted-foreground" />
                    </button>
                  );
                })
              )}
            </div>

            <div className="shrink-0 border-t border-border px-3 py-3">
              <Eyebrow tone="section">Snoozed</Eyebrow>
              <p className="mt-1 font-mono text-micro text-subtle-foreground">
                {stats?.snoozed ? `${stats.snoozed} snoozed for later` : "Nothing snoozed"}
              </p>
            </div>
          </aside>

          <section aria-label="Selected session" className="min-w-0 flex-1 overflow-y-auto">
            {active ? (
              <>
                <div className="border-b border-border px-6 py-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate font-mono text-sm font-semibold">{active.sessionName}</h2>
                      <p className="mt-0.5 truncate font-mono text-xs text-subtle-foreground">
                        {[active.projectName, location].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 flex-wrap justify-end gap-1.5">
                      {active.contextPercent !== undefined && (
                        <Chip tone={active.contextPercent >= 80 ? "warning" : "neutral"}>
                          {active.contextPercent}% context
                        </Chip>
                      )}
                      {active.cost && <Chip>{active.cost}</Chip>}
                      {active.branch && (
                        <Chip className="gap-1">
                          <GitBranch className="size-2.5" aria-hidden="true" />
                          {active.branch}
                        </Chip>
                      )}
                      {active.diff && (
                        <Chip className="gap-1">
                          <span>{active.diff.files}f</span>
                          <span className="text-pulse">+{active.diff.added}</span>
                          <span className="text-destructive">-{active.diff.removed}</span>
                        </Chip>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-4 p-6">
                  <section className="rounded-lg border border-signal-amber/30 bg-signal-amber/10 p-4">
                    <div className="flex items-center gap-2">
                      <Zap className="size-3.5 shrink-0 text-signal-amber" aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-signal-amber">Claude is asking for permission</h3>
                      <span className="ml-auto flex items-center gap-1.5">
                        <Terminal className="size-3 text-signal-amber" aria-hidden="true" />
                        <Chip tone="warning" variant="filled">
                          {active.tool ?? "Tool"}
                        </Chip>
                      </span>
                    </div>

                    {commandLine && (
                      <pre className="mt-3 overflow-x-auto rounded-md border border-border bg-background/70 px-3 py-2 font-mono text-xs text-foreground">
                        {commandLine}
                      </pre>
                    )}

                    <p className="mt-3 text-sm text-foreground">{active.summary}</p>
                    {active.detail && <p className="mt-1 text-xs text-muted-foreground">{active.detail}</p>}

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {options.map((option) => (
                        <Chip key={option} tone="warning">
                          {option}
                        </Chip>
                      ))}
                    </div>
                  </section>

                  <div className="grid grid-cols-2 gap-4">
                    <section className="min-w-0 rounded-lg border border-border bg-surface-1 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Eyebrow tone="console">Last 40 lines</Eyebrow>
                        <span className="font-mono text-micro text-subtle-foreground">{transcript.length} lines</span>
                      </div>
                      {transcript.length === 0 ? (
                        <p className="mt-2 font-mono text-micro text-subtle-foreground">No transcript captured.</p>
                      ) : (
                        <div className="mt-2 max-h-56 overflow-y-auto font-mono text-micro leading-normal">
                          {transcript.map((line, lineIndex) => (
                            <div
                              key={lineIndex}
                              className={cn(
                                "whitespace-pre-wrap",
                                /^[+✔✓]/.test(line)
                                  ? "text-pulse"
                                  : /^[-✗]/.test(line)
                                    ? "text-destructive"
                                    : "text-muted-foreground",
                              )}
                            >
                              {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="min-w-0 rounded-lg border border-border bg-surface-1 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Eyebrow tone="console">Changes</Eyebrow>
                        {active.diff && (
                          <span className="font-mono text-micro text-subtle-foreground">
                            {active.diff.files} files · <span className="text-pulse">+{active.diff.added}</span>{" "}
                            <span className="text-destructive">-{active.diff.removed}</span>
                          </span>
                        )}
                      </div>
                      {files.length === 0 ? (
                        <p className="mt-2 font-mono text-micro text-subtle-foreground">No file changes.</p>
                      ) : (
                        <div className="mt-2 space-y-1 font-mono text-micro">
                          {files.map((file) => (
                            <div key={file.path} className="flex min-w-0 items-center gap-2">
                              <span className="w-5 shrink-0 text-subtle-foreground">{file.status}</span>
                              <TruncatedText value={file.path} className="min-w-0 flex-1 text-muted-foreground" />
                              <span className="shrink-0 text-pulse">+{file.added}</span>
                              <span className="w-6 shrink-0 text-right text-destructive">-{file.removed}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8">
                <p className="font-mono text-xs text-subtle-foreground">No sessions match this filter.</p>
              </div>
            )}
          </section>

          <aside className="flex w-[286px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4">
            <section>
              <Eyebrow tone="section">Decide</Eyebrow>
              {safeKeystroke && (
                <p className="mt-2 font-mono text-micro text-subtle-foreground">
                  Sends {formatKeystroke(safeKeystroke)} to the pane
                </p>
              )}
              <div className="mt-2 space-y-1">
                {decideActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.key}
                      type="button"
                      onClick={action.onClick}
                      disabled={action.disabled}
                      className={actionClass(action.primary)}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-left">{action.label}</span>
                      {action.meta && (
                        <span className="shrink-0 font-mono text-micro text-subtle-foreground">{action.meta}</span>
                      )}
                      <Kbd>{action.hint}</Kbd>
                    </button>
                  );
                })}
              </div>

              {awaitingConfirm && approveKeystroke && (
                <div
                  role="group"
                  aria-label="Confirm approval"
                  className="mt-2 rounded-md border border-signal-amber/40 bg-signal-amber/10 p-2.5"
                >
                  <p className="font-mono text-micro text-signal-amber">
                    Send {formatKeystroke(approveKeystroke)} to the pane?
                  </p>
                  <div className="mt-2 flex gap-1.5">
                    <button
                      type="button"
                      onClick={confirmApproval}
                      className="h-7 flex-1 rounded-md border border-signal-amber/40 bg-signal-amber/20 font-mono text-micro text-signal-amber hover:bg-signal-amber/30"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingApproval(null)}
                      className="h-7 flex-1 rounded-md border border-border font-mono text-micro text-muted-foreground hover:bg-surface-1 hover:text-foreground"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </section>

            <section>
              <Eyebrow tone="section">Later</Eyebrow>
              <div className="mt-2 space-y-1">
                {laterActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <button
                      key={action.key}
                      type="button"
                      onClick={action.onClick}
                      disabled={action.disabled}
                      className={actionClass(false)}
                    >
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-left">{action.label}</span>
                      <Kbd>{action.hint}</Kbd>
                    </button>
                  );
                })}
              </div>
            </section>
          </aside>
        </div>
      )}

      <footer className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface-1 px-5 py-1 font-mono text-micro text-subtle-foreground">
        <span>
          {blockedCount} blocked · {machineCount} machines
        </span>
        {stats?.approvedToday !== undefined && <span>{stats.approvedToday} approved today</span>}
        {stats?.snoozed !== undefined && <span>{stats.snoozed} snoozed</span>}
        <span className="ml-auto hidden sm:inline">
          J/K move · ⏎ open{approveKeystroke ? " · A approve" : ""} · S snooze · F flag · M mute · Esc close
        </span>
      </footer>
    </div>
  );
}
