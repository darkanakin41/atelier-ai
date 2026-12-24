import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { NEEDS_YOU, blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { formatAdded } from "@/lib/gitDiff";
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
import { attentionAnswers, hasTimeToRead, type AttentionAnswer } from "@/lib/attentionApproval";
import { isHeldKeyRepeat } from "@/lib/heldKey";
import { scrollUnread } from "@/lib/scrollUnread";

type Props = {
  items: AttentionQueueItem[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  onOpen: (item: AttentionQueueItem) => void;
  onClose: () => void;
  onFlag?: (item: AttentionQueueItem) => void;
  onMute?: (item: AttentionQueueItem) => void;
  /** Resolves to whether the answer was sent. */
  onAnswer?: (item: AttentionQueueItem, answer: AttentionAnswer) => Promise<boolean>;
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

const READ_FIRST = "There is more to read. Try again once you have read to the end.";

export function AttentionQueue({
  items,
  selectedIndex,
  onSelect,
  onOpen,
  onClose,
  onFlag,
  onMute,
  onAnswer,
  onSnooze,
  onReturn,
  onHandoff,
  onReview,
  snoozed = [],
  now,
  stats,
}: Props) {
  const [filter, setFilter] = useState<AttentionQueueFilter>("all");
  const [pendingApproval, setPendingApproval] = useState<{ promptId: string; keystroke: string } | null>(null);
  const [readFirst, setReadFirst] = useState(false);
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const [detailOpen, setDetailOpen] = useState(false);
  const detailRef = useRef<HTMLElement>(null);
  const commandRef = useRef<HTMLPreElement>(null);
  const narrow = useMediaQuery("(max-width: 1100px)");

  const visibleRows = useMemo(
    () =>
      items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !(item.promptId && decided.has(item.promptId)))
        .filter(({ item }) => matchesAttentionFilter(item, filter)),
    [items, filter, decided],
  );

  const visibleSelectedIndex = visibleRows.findIndex((row) => row.index === selectedIndex);
  const activeVisibleIndex = visibleSelectedIndex >= 0 ? visibleSelectedIndex : 0;
  const active = visibleRows[activeVisibleIndex]?.item;
  const fallbackIndex = visibleSelectedIndex < 0 ? visibleRows[0]?.index : undefined;

  // A filter can hide the selected row. Select the one shown instead, so that it
  // stays selected when the queue changes.
  useEffect(() => {
    if (fallbackIndex !== undefined) onSelect(fallbackIndex);
  }, [fallbackIndex, onSelect]);

  const promptId = active?.promptId;
  const answers = active && promptId && onAnswer
    ? attentionAnswers({ options: active.options ?? [], complete: !!active.complete })
    : [];
  const allow = answers.find((answer) => answer.kind === "allow");
  const denial = answers.find((answer) => answer.kind === "deny");
  const pendingAnswer =
    (pendingApproval?.promptId === promptId &&
      answers.find((answer) => answer.keystroke === pendingApproval?.keystroke)) ||
    null;
  const awaitingConfirm = pendingAnswer !== null;
  const detailHidden = narrow && !detailOpen;

  useEffect(() => {
    setPendingApproval(null);
    setReadFirst(false);
  }, [active?.sessionId, promptId]);

  // Only a prompt that replaced another one: the first was there when the queue opened.
  const promptShownAtRef = useRef(-Infinity);
  const shownPromptRef = useRef(promptId);
  useLayoutEffect(() => {
    if (shownPromptRef.current === promptId) return;
    shownPromptRef.current = promptId;
    promptShownAtRef.current = performance.now();
  }, [promptId]);

  const sendingRef = useRef(new Set<string>());
  // The part of sendingRef sent since the user last chose an agent.
  const sentFromHereRef = useRef(new Set<string>());
  const answeredAtRef = useRef(-Infinity);
  useLayoutEffect(() => {
    if (decided.size > 0) answeredAtRef.current = performance.now();
  }, [decided]);

  useEffect(() => {
    if (!narrow) setDetailOpen(false);
  }, [narrow]);

  const send = async (answer: AttentionAnswer) => {
    if (!active || !promptId || !onAnswer) return;
    // An approval has its own confirmation instead.
    if (answer.kind === "deny" && !hasTimeToRead(promptShownAtRef.current)) return;
    setPendingApproval(null);
    sendingRef.current.add(promptId);
    sentFromHereRef.current.add(promptId);
    const sent = await onAnswer(active, answer);
    sendingRef.current.delete(promptId);
    sentFromHereRef.current.delete(promptId);
    if (sent) setDecided((previous) => new Set(previous).add(promptId));
  };

  const showUnread = () => {
    const unread =
      !!commandRef.current && !!detailRef.current && scrollUnread(commandRef.current, detailRef.current);
    setReadFirst(unread);
    return unread;
  };

  const requestApproval = (answer: AttentionAnswer) => {
    if (!promptId || showUnread()) return;
    setPendingApproval({ promptId, keystroke: answer.keystroke });
  };

  const confirmApproval = () => {
    if (!pendingAnswer || showUnread()) return;
    void send(pendingAnswer);
  };

  const choose = (index: number) => {
    sentFromHereRef.current.clear();
    onSelect(index);
  };

  const selectRow = (index: number) => {
    choose(index);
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
        target?.isContentEditable ||
        // An open menu or dialog has the keyboard, and lets its letter keys through.
        target?.closest('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]')
      ) {
        return;
      }

      const onButton = !!target?.closest("button");
      // The button keeps its focus from one agent to the next.
      if (onButton && event.key === "Enter" && isHeldKeyRepeat(event)) {
        event.preventDefault();
        return;
      }

      const action = attentionQueueKeyAction({
        key: event.key,
        hasModifier: event.metaKey || event.ctrlKey || event.altKey,
        onButton,
        hasActive: !!active,
        detailHidden,
        awaitingConfirm,
        canApprove: !!allow,
        canDeny: !!denial,
        canFlag: !!onFlag,
        canMute: !!onMute,
        canSnooze: !!onSnooze,
        canHandoff: !!onHandoff,
        canReview: !!onReview,
      });
      if (action.type === "ignore") return;
      // A held key must not run through "ask" and "confirm" in one press.
      if (isHeldKeyRepeat(event) && action.type !== "move") {
        event.preventDefault();
        return;
      }

      const move = (delta: number) => {
        if (visibleRows.length === 0) return;
        const next = nextIndex(activeVisibleIndex, visibleRows.length, delta);
        if (next !== activeVisibleIndex) choose(visibleRows[next].index);
      };

      switch (action.type) {
        case "move":
          event.preventDefault();
          move(action.delta);
          break;
        case "open":
          if (active) {
            event.preventDefault();
            // A second Enter meant for the answer must not open the next agent's pane.
            const answering =
              (!!promptId && sendingRef.current.has(promptId)) ||
              [...sentFromHereRef.current].some((sent) => !items.some((item) => item.promptId === sent));
            if (event.key === "Enter" && (answering || !hasTimeToRead(answeredAtRef.current))) break;
            onOpen(active);
          }
          break;
        case "showDetail":
          event.preventDefault();
          setDetailOpen(true);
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
          if (allow) requestApproval(allow);
          break;
        case "confirmApprove":
          event.preventDefault();
          confirmApproval();
          break;
        case "deny":
          event.preventDefault();
          if (denial) void send(denial);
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
  });

  const decideActions: AttentionActionDescriptor[] = active
    ? [
        ...answers.map((answer) => ({
          key: answer.keystroke,
          label: answer.label,
          hint: answer === allow ? "A" : answer === denial ? "D" : undefined,
          meta: formatKeystroke(answer.keystroke),
          icon: answer.kind === "allow" ? Check : Ban,
          onClick: () => (answer.kind === "allow" ? requestApproval(answer) : void send(answer)),
          primary: answer === allow,
        })),
        { key: "open", label: "Open pane", hint: "⏎", icon: ExternalLink, onClick: () => onOpen(active), primary: !allow },
        ...(onReview
          ? [{ key: "review", label: "Review changes", hint: "V", icon: FileDiff, onClick: () => onReview(active) }]
          : []),
        { key: "reply", label: "Reply in pane", hint: "R", icon: MessageSquare, onClick: () => onOpen(active) },
        // A new button for each prompt, so that focus never stays on the next one's.
      ].map((action) => ({ ...action, key: `${promptId ?? active.sessionId}:${action.key}` }))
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
    detailHidden ? "⏎ read" : null,
    !detailHidden && allow ? "A approve" : null,
    !detailHidden && denial ? "D deny" : null,
    detailHidden ? null : awaitingConfirm ? "⏎ confirm" : "⏎ open",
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
  const location = active
    ? [active.workspaceName, active.host ?? "local", active.agentLabel ?? "agent"].join(" · ")
    : "";

  const decideRail = active ? (
    <AttentionDecideRail
      decide={decideActions}
      later={laterActions}
      pendingAnswer={pendingAnswer}
      notice={readFirst ? READ_FIRST : undefined}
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
            Every session that needs you · all machines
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
                <Eyebrow tone="section">{NEEDS_YOU}</Eyebrow>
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
                    ? `${blockedSessionLabel(snoozedCount)} · snoozed`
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
                        <StatusDot status="blocked" />
                        <TruncatedText value={item.sessionName} className="min-w-0 flex-1 font-mono text-xs font-medium" />
                        {item.tool && <Chip tone="warning">{item.tool}</Chip>}
                        <span className="shrink-0 font-mono text-micro tabular-nums text-subtle-foreground">
                          {item.promptId || item.waitingMs > 0 ? formatWaiting(item.waitingMs) : "—"}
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
            key={promptId ?? active?.sessionId}
            ref={detailRef}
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
                          <span className="text-pulse">{formatAdded(active.diff)}</span>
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
                      <h3 className="text-sm font-semibold text-signal-amber">{promptId ? "Claude is asking for permission" : "This session needs you"}</h3>
                      {active.tool && (
                        <span className="ml-auto flex items-center gap-1.5">
                          <Terminal className="size-3 text-signal-amber" aria-hidden="true" />
                          <Chip tone="warning" variant="filled">
                            {active.tool}
                          </Chip>
                        </span>
                      )}
                    </div>

                    {active.command && (
                      <pre
                        ref={commandRef}
                        className="mt-3 rounded-md border border-border bg-background/70 px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap text-foreground"
                      >
                        {active.command}
                      </pre>
                    )}

                    <p className="mt-3 text-sm text-foreground">{active.summary}</p>
                    {active.detail && <p className="mt-1 text-xs text-muted-foreground">{active.detail}</p>}

                    {!promptId ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Atelier reads a prompt only while its pane is open. Open the pane to read and answer it.
                      </p>
                    ) : (
                      !active.complete && (
                        <p className="mt-2 text-xs text-signal-amber">
                          Atelier did not read all of this prompt. Open the pane to read and answer it.
                        </p>
                      )
                    )}

                    {!!active.options?.length && (
                      <ol aria-label="Options in the prompt" className="mt-3 list-inside list-decimal text-xs text-muted-foreground">
                        {active.options.map((option, optionIndex) => (
                          <li key={optionIndex}>{option}</li>
                        ))}
                      </ol>
                    )}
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
                            {active.diff.files} files · <span className="text-pulse">{formatAdded(active.diff)}</span>{" "}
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
                              <span className="shrink-0 text-pulse">{formatAdded(file)}</span>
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
                    <p className="text-sm text-foreground">{blockedSessionLabel(snoozedCount)} · snoozed</p>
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
          {blockedSessionLabel(blockedCount)}
          {snoozedCount > 0 ? ` · ${snoozedCount} snoozed` : ""} · {machineCount} machines
        </span>
        {stats?.approvedToday !== undefined && <span>{stats.approvedToday} approved today</span>}
        <span className="ml-auto hidden md:inline">{footerKeys.join(" · ")}</span>
      </footer>
    </div>
  );
}
