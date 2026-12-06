import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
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
import { Chip } from "@/components/atoms/Chip";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { IconButton } from "@/components/atoms/IconButton";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { AttentionDecideRail } from "@/components/molecules/AttentionDecideRail";
import { AttentionLaterTray, type SnoozedAttentionEntry } from "@/components/molecules/AttentionLaterTray";
import { formatKeystroke, type AttentionActionDescriptor } from "@/lib/attentionActions";
import { attentionQueueKeyAction } from "@/lib/attentionKeyAction";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/useMediaQuery";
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
  onSnooze?: (item: AttentionQueueItem, minutes?: number) => void;
  onReturn?: (item: AttentionQueueItem) => void;
  onHandoff?: (item: AttentionQueueItem) => void;
  onReview?: (item: AttentionQueueItem) => void;
  snoozed?: SnoozedAttentionEntry[];
  now?: number;
  stats?: AttentionQueueStats;
};

const FILTERS: { id: AttentionQueueFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "bash", label: "Bash" },
  { id: "edit", label: "Edit" },
  { id: "review", label: "Review" },
];

const DEFAULT_OPTIONS = ["Approve once", "Always allow", "Deny"];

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
  onReturn,
  onHandoff,
  onReview,
  snoozed = [],
  now,
  stats,
}: Props) {
  const [filter, setFilter] = useState<AttentionQueueFilter>("all");
  const [pendingApproval, setPendingApproval] = useState<{ sessionId: string; keystroke: string } | null>(null);
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const [detailOpen, setDetailOpen] = useState(false);
  const narrow = useMediaQuery("(max-width: 1100px)");

  const visibleRows = useMemo(
    () =>
      items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !decided.has(item.sessionId))
        .filter(({ item }) => matchesAttentionFilter(item, filter)),
    [items, filter, decided],
  );

  const markDecided = useCallback((sessionId: string) => {
    setDecided((previous) => {
      const next = new Set(previous);
      next.add(sessionId);
      return next;
    });
  }, []);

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

  useEffect(() => {
    if (!narrow) setDetailOpen(false);
  }, [narrow]);

  const requestApproval = useCallback(() => {
    if (!active || !approveKeystroke) return;
    setPendingApproval({ sessionId: active.sessionId, keystroke: approveKeystroke });
  }, [active, approveKeystroke]);

  const confirmApproval = useCallback(() => {
    if (!active || !approveKeystroke) return;
    onApprove?.(active, approveKeystroke);
    markDecided(active.sessionId);
    setPendingApproval(null);
  }, [active, approveKeystroke, onApprove, markDecided]);

  const deny = useCallback(() => {
    if (!active || !onDeny) return;
    setPendingApproval(null);
    markDecided(active.sessionId);
    onDeny(active);
  }, [active, onDeny, markDecided]);

  const selectRow = (index: number) => {
    onSelect(index);
    if (narrow) setDetailOpen(true);
  };

  const blockedCount = stats?.blocked ?? items.length;
  const machineCount = stats?.machines ?? new Set(items.map((item) => item.host ?? "local")).size;
  const snoozedCount = Math.max(snoozed.length, stats?.snoozed ?? 0);
  const position = visibleRows.length === 0 ? 0 : activeVisibleIndex + 1;
  const progress = visibleRows.length === 0 ? 0 : Math.round((position / visibleRows.length) * 100);
  const allClear = items.length === 0 && snoozedCount === 0;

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

      const action = attentionQueueKeyAction({
        key: event.key,
        hasModifier: event.metaKey || event.ctrlKey || event.altKey,
        onButton: !!target?.closest("button"),
        hasActive: !!active,
        awaitingConfirm,
        canApprove: !!approveKeystroke,
        canDeny: !!denyKeystroke,
        canFlag: !!onFlag,
        canMute: !!onMute,
        canSnooze: !!onSnooze,
        canHandoff: !!onHandoff,
        canReview: !!onReview,
      });
      if (action.type === "ignore") return;

      const move = (delta: number) => {
        if (visibleRows.length === 0) return;
        const next = nextIndex(activeVisibleIndex, visibleRows.length, delta);
        onSelect(visibleRows[next].index);
      };

      switch (action.type) {
        case "move":
          event.preventDefault();
          move(action.delta);
          break;
        case "open":
          if (active) {
            event.preventDefault();
            onOpen(active);
          }
          break;
        case "close":
          event.preventDefault();
          onClose();
          break;
        case "cancelConfirm":
          event.preventDefault();
          setPendingApproval(null);
          break;
        case "requestApprove":
          event.preventDefault();
          requestApproval();
          break;
        case "confirmApprove":
          event.preventDefault();
          confirmApproval();
          break;
        case "deny":
          event.preventDefault();
          deny();
          break;
        case "flag":
          if (active && onFlag) {
            event.preventDefault();
            onFlag(active);
          }
          break;
        case "review":
          if (active && onReview) {
            event.preventDefault();
            onReview(active);
          }
          break;
        case "mute":
          if (active && onMute) {
            event.preventDefault();
            onMute(active);
          }
          break;
        case "snooze":
          if (active && onSnooze) {
            event.preventDefault();
            onSnooze(active);
          }
          break;
        case "handoff":
          if (active && onHandoff) {
            event.preventDefault();
            onHandoff(active);
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active, activeVisibleIndex, visibleRows, onSelect, onOpen, onClose, onFlag, onMute, onDeny, onReview, onSnooze, onHandoff, approveKeystroke, denyKeystroke, awaitingConfirm, requestApproval, confirmApproval, deny]);

  const decideActions: AttentionActionDescriptor[] = active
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
          ? [{ key: "deny", label: "Deny", hint: "D", meta: formatKeystroke(denyKeystroke), icon: Ban, onClick: deny }]
          : []),
        { key: "open", label: "Open pane", hint: "⏎", icon: ExternalLink, onClick: () => onOpen(active), primary: !approveKeystroke },
        ...(onReview
          ? [{ key: "review", label: "Review changes", hint: "V", icon: FileDiff, onClick: () => onReview(active) }]
          : []),
        { key: "reply", label: "Reply in pane", hint: "R", icon: MessageSquare, onClick: () => onOpen(active) },
      ]
    : [];

  const laterActions: AttentionActionDescriptor[] = active
    ? [
        ...(onSnooze ? [{ key: "snooze", label: "Snooze", hint: "S", icon: Clock, onClick: () => onSnooze(active) }] : []),
        ...(onFlag ? [{ key: "flag", label: active.flagged ? "Unflag" : "Flag", hint: "F", icon: Flag, onClick: () => onFlag(active) }] : []),
        ...(onHandoff ? [{ key: "handoff", label: "Handoff", hint: "H", icon: ArrowRight, onClick: () => onHandoff(active) }] : []),
        ...(onMute ? [{ key: "mute", label: active.muted ? "Unmute" : "Mute", hint: "M", icon: BellOff, onClick: () => onMute(active) }] : []),
      ]
    : [];

  const footerKeys = [
    "J/K move",
    approveKeystroke ? "A approve" : null,
    denyKeystroke ? "D deny" : null,
    awaitingConfirm ? "⏎ confirm" : "⏎ open",
    "R reply",
    onSnooze ? "S snooze" : null,
    onFlag ? "F flag" : null,
    onMute ? "M mute" : null,
    onHandoff ? "H handoff" : null,
    onReview ? "V review" : null,
    "Esc close",
  ].filter(Boolean);

  const transcript = active?.transcript?.slice(-40) ?? [];
  const files = active?.files ?? [];
  const options = (active?.options?.length ? active.options : DEFAULT_OPTIONS).slice(0, 3);
  const commandLine = active?.command ?? active?.files?.[0]?.path;
  const location = active
    ? [active.workspaceName, active.host ?? "local", active.agentLabel ?? "agent"].join(" · ")
    : "";

  const decideRail = active ? (
    <AttentionDecideRail
      decide={decideActions}
      later={laterActions}
      approveKeystroke={approveKeystroke}
      sendsKeystroke={safeKeystroke}
      awaitingConfirm={awaitingConfirm}
      onConfirm={confirmApproval}
      onCancelConfirm={() => setPendingApproval(null)}
      onSnoozeMinutes={onSnooze ? (minutes) => onSnooze(active, minutes) : undefined}
      variant={narrow ? "sheet" : "rail"}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-foreground" data-testid="attention-queue">
      <header className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-3">
        {narrow && detailOpen && (
          <IconButton icon={ArrowLeft} label="Back to queue" size="md" onClick={() => setDetailOpen(false)} />
        )}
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
            className="hidden h-1 w-40 overflow-hidden rounded-full bg-surface-2 sm:block"
          >
            <div className="h-full rounded-full bg-signal-amber" style={{ width: `${progress}%` }} />
          </div>
          <IconButton icon={X} label="Close attention queue" size="md" onClick={onClose} />
        </div>
      </header>

      {allClear ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <span className="flex size-10 items-center justify-center rounded-full border border-pulse/30 bg-pulse/10">
            <StatusDot tone="pulse" size="md" label="All clear" />
          </span>
          <p className="text-sm text-muted-foreground">All clear — nothing needs you.</p>
        </div>
      ) : (
        <div className={cn("flex min-h-0 flex-1", narrow ? "flex-col" : "flex-row")}>
          <aside
            className={cn(
              "flex min-h-0 flex-col border-border",
              narrow ? "w-full flex-1 border-r-0" : "w-[300px] shrink-0 border-r",
              narrow && detailOpen && "hidden",
            )}
          >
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
                      "h-7 rounded-full border px-2.5 font-mono text-micro transition-colors",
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
                <p className="px-3 py-6 font-mono text-xs text-subtle-foreground">
                  {items.length === 0 && snoozedCount > 0
                    ? `${snoozedCount} blocked · snoozed`
                    : "No sessions match this filter."}
                </p>
              ) : (
                visibleRows.map(({ item, index }) => {
                  const selected = item === active;
                  return (
                    <button
                      key={item.sessionId}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => selectRow(index)}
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

            <AttentionLaterTray
              entries={snoozed}
              now={now ?? 0}
              onReturn={onReturn ?? (() => {})}
              onSnooze={onSnooze ?? (() => {})}
            />
          </aside>

          <section
            aria-label="Selected session"
            className={cn(
              "min-h-0 flex-1 overflow-y-auto",
              narrow && !detailOpen && "hidden",
            )}
          >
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

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                {snoozedCount > 0 && items.length === 0 ? (
                  <>
                    <StatusDot tone="amber" size="md" label="Snoozed" />
                    <p className="text-sm text-foreground">{snoozedCount} blocked · snoozed</p>
                    <p className="font-mono text-micro text-subtle-foreground">
                      They will return to the queue when the snooze ends.
                    </p>
                  </>
                ) : (
                  <p className="font-mono text-xs text-subtle-foreground">No sessions match this filter.</p>
                )}
              </div>
            )}
          </section>

          {!narrow && (
            <aside className="flex w-[286px] shrink-0 flex-col overflow-y-auto border-l border-border p-4">
              {decideRail}
            </aside>
          )}

          {narrow && detailOpen && (
            <div className="max-h-[45vh] shrink-0 overflow-y-auto border-t border-border bg-surface-1 pt-3">
              {decideRail}
            </div>
          )}
        </div>
      )}

      <footer className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface-1 px-5 py-1 font-mono text-micro text-subtle-foreground">
        <span>
          {blockedCount} blocked
          {snoozedCount > 0 ? ` · ${snoozedCount} snoozed` : ""} · {machineCount} machines
        </span>
        {stats?.approvedToday !== undefined && <span>{stats.approvedToday} approved today</span>}
        <span className="ml-auto hidden md:inline">{footerKeys.join(" · ")}</span>
      </footer>
    </div>
  );
}
