import { useMemo, useRef, useState } from "react";
import { Bell, ChevronRight, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/atoms/EmptyState";
import { StatusDot } from "@/components/atoms/StatusDot";
import { TruncatedText } from "@/components/atoms/TruncatedText";
import { cn } from "@/lib/utils";
import { ariaControlsWhenExpanded } from "@/lib/disclosure";
import { formatRelativeTime } from "@/lib/time";
import {
  useNotifications,
  useUnreadNotificationCount,
  countUnread,
  isEventUnread,
  isEventStale,
  type NotificationEvent,
} from "@/store/notifications";
import { useWorkspaces, useSessionStatusMap, useSessionUnreadMap } from "@/store/workspaces";
import { statusAccentColor, type SessionStatus } from "@/lib/sessionStatus";
import { notificationRowLabel, notificationStatusWord } from "@/lib/notifications";
import { jumpAndFocusSession } from "@/lib/jumpAndFocusSession";

type FilterType = "all" | "blocked" | "done" | "exited";

const FILTERS: { value: FilterType; label: string }[] = [
  { value: "all", label: "All" },
  { value: "blocked", label: "Blocked" },
  { value: "done", label: "Done" },
  { value: "exited", label: "Exited" },
];

// Only these three types are ever pushed today (see useNotificationWatcher) — anything
// else falls back to a neutral dot rather than assuming a color it hasn't earned.
function toStatus(type: string): SessionStatus {
  return type === "blocked" || type === "done" || type === "exited" ? type : "idle";
}

type Group = { workspaceId: string; name: string; unread: number; events: NotificationEvent[] };

export function NotificationCenter() {
  const events = useNotifications((s) => s.events);
  const markRead = useNotifications((s) => s.markRead);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const dismiss = useNotifications((s) => s.dismiss);
  const clear = useNotifications((s) => s.clear);
  const restore = useNotifications((s) => s.restore);
  const unreadCount = useUnreadNotificationCount();
  const workspaces = useWorkspaces((s) => s.workspaces);
  // Scoped, primitive-valued derived slices instead of the raw layouts tree
  // (#493) — isEventUnread/isEventStale only ever look at a session's status
  // and unread flag, so an unrelated field ticking (liveCwd, shellReady, …)
  // no longer re-renders the whole notification popover.
  const sessionStatusMap = useSessionStatusMap();
  const sessionUnreadMap = useSessionUnreadMap();

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterType>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // Radix restores focus to the trigger on close, which races the jumped-to
  // terminal's own focus below — but only a jump moves focus anywhere, so
  // Escape/outside-click/toggle should keep Radix's default restoration.
  const jumpedRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Always mounted (unlike the popover content) so a polite announcement
  // still reaches a screen reader when toasts are off — the toast watcher's
  // own announcement path is gated by workspace/session mute, not this one.
  const liveSummary = useMemo(() => {
    const sessions = { blocked: new Set<string>(), done: new Set<string>(), exited: new Set<string>() };
    for (const event of events) {
      if (!isEventUnread(event, sessionStatusMap, sessionUnreadMap)) continue;
      const bucket = toStatus(event.type);
      if (bucket === "blocked" || bucket === "done" || bucket === "exited") {
        sessions[bucket].add(event.paneId ?? event.id);
      }
    }
    const parts: string[] = [];
    if (sessions.blocked.size > 0) {
      parts.push(`${sessions.blocked.size} ${sessions.blocked.size === 1 ? "needs" : "need"} approval`);
    }
    if (sessions.done.size > 0) parts.push(`${sessions.done.size} finished`);
    if (sessions.exited.size > 0) parts.push(`${sessions.exited.size} exited`);
    return parts.length > 0 ? `Notifications: ${parts.join(", ")}` : "No unread notifications";
  }, [events, sessionStatusMap, sessionUnreadMap]);

  const groups = useMemo(() => {
    const filtered = filter === "all" ? events : events.filter((e) => e.type === filter);
    const map = new Map<string, Group>();
    for (const event of filtered) {
      let group = map.get(event.workspaceId);
      if (!group) {
        const name = workspaces.find((w) => w.id === event.workspaceId)?.name ?? "Workspace";
        group = { workspaceId: event.workspaceId, name, unread: 0, events: [] };
        map.set(event.workspaceId, group);
      }
      group.events.push(event);
    }
    for (const group of map.values()) {
      group.unread = countUnread(group.events, sessionStatusMap, sessionUnreadMap);
    }
    return [...map.values()];
  }, [events, filter, workspaces, sessionStatusMap, sessionUnreadMap]);

  function onJump(event: NotificationEvent) {
    markRead(event.id);
    if (event.paneId && jumpAndFocusSession(event.workspaceId, event.paneId)) jumpedRef.current = true;
    else useWorkspaces.getState().open(event.workspaceId);
    setOpen(false);
  }

  function onDismiss(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    dismiss(id);
  }

  // Snapshot from the store directly (not the `events` prop) so a push that
  // lands between the last render and this click isn't lost — clear() itself
  // reads the live list, and the undo snapshot must match what it destroys.
  function onClearAll() {
    const cleared = useNotifications.getState().events;
    clear();
    toast("Notifications cleared", {
      action: { label: "Undo", onClick: () => restore(cleared) },
      duration: 8000,
    });
  }

  function toggleCollapsed(workspaceId: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(workspaceId)) next.delete(workspaceId);
      else next.add(workspaceId);
      return next;
    });
  }

  return (
    <>
      <span role="status" aria-live="polite" className="sr-only">
        {liveSummary}
      </span>
      <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Notifications" className="relative">
              <Bell className="size-4" />
              {unreadCount > 0 && (
                <span
                  className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-destructive px-0.5 text-xs font-medium leading-none text-destructive-foreground"
                  aria-label={`${unreadCount} unread ${unreadCount === 1 ? "session" : "sessions"}`}
                >
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Notifications</TooltipContent>
      </Tooltip>
      <PopoverContent
        className="w-96 gap-0 p-0"
        align="end"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          headingRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (jumpedRef.current) e.preventDefault();
          jumpedRef.current = false;
        }}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-2.5">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-xs font-semibold tracking-wide text-foreground outline-none"
          >
            Notifications
          </h2>
          <div className="flex items-center gap-3">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                Mark all read
              </button>
            )}
            <button
              type="button"
              onClick={onClearAll}
              disabled={events.length === 0}
              className="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
            >
              Clear all
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              aria-pressed={filter === f.value}
              className={cn(
                "rounded-full px-2 py-0.5 text-xs font-medium transition-colors",
                filter === f.value ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex max-h-96 flex-col gap-0.5 overflow-y-auto border-t border-border p-1.5">
          {groups.length === 0 && (
            <EmptyState
              icon={Bell}
              title="No notifications"
              description={events.length === 0 ? "You're all caught up" : "Nothing matches this filter"}
            />
          )}
          {groups.map((group) => {
            const panelId = `notification-group-${group.workspaceId}`;
            return (
              <div key={group.workspaceId}>
                <button
                  type="button"
                  onClick={() => toggleCollapsed(group.workspaceId)}
                  aria-expanded={!collapsed.has(group.workspaceId)}
                  aria-controls={ariaControlsWhenExpanded(collapsed.has(group.workspaceId), panelId)}
                  className="flex w-full items-center gap-1.5 rounded-md py-1 pr-2 pl-2 text-left hover:bg-accent/60"
                >
                  <ChevronRight
                    className={cn(
                      "size-3 shrink-0 text-muted-foreground transition-transform",
                      !collapsed.has(group.workspaceId) && "rotate-90",
                    )}
                  />
                  <TruncatedText value={group.name} className="flex-1 text-xs font-medium text-foreground" />
                  {group.unread > 0 && (
                    <span className="ml-1 shrink-0 rounded-full bg-primary/20 px-1.5 text-xs font-semibold leading-4 text-foreground">
                      {group.unread}
                    </span>
                  )}
                </button>
                {!collapsed.has(group.workspaceId) && (
                  <div id={panelId}>
                    {group.events.map((event) => {
                      const unread = isEventUnread(event, sessionStatusMap, sessionUnreadMap);
                      const stale = isEventStale(event, sessionStatusMap);
                      const statusWord = notificationStatusWord(event.type);
                      const label = notificationRowLabel(event.message, group.name, statusWord);
                      const showLabel = label !== "" && label !== statusWord;
                      const fullTime = new Date(event.timestamp).toLocaleString();
                      const fullTimeId = `notification-time-${event.id}`;
                      return (
                      <div
                        key={event.id}
                        className="group/row relative flex items-start gap-1.5 rounded-md py-1.5 pr-1 pl-2"
                        style={{ borderLeft: `2px solid ${unread ? statusAccentColor(toStatus(event.type)) : "transparent"}` }}
                      >
                        <button
                          type="button"
                          onClick={() => onJump(event)}
                          aria-describedby={fullTimeId}
                          className="flex flex-1 items-start gap-2 rounded-md py-0.5 text-left hover:bg-accent"
                        >
                          <StatusDot status={toStatus(event.type)} className="mt-1.5" />
                          <span className="min-w-0 flex-1 leading-tight">
                            <span className={cn("flex flex-wrap items-center gap-1.5", stale && "line-through")}>
                              <span
                                className={cn(
                                  "text-xs",
                                  stale && "line-through",
                                  unread && !stale ? "font-medium text-foreground" : "text-muted-foreground",
                                )}
                              >
                                {statusWord}
                              </span>
                              {unread && (
                                <span className="rounded-full bg-primary/20 px-1 text-[10px] font-semibold uppercase tracking-wide text-foreground">
                                  Unread
                                </span>
                              )}
                              {showLabel && (
                                <TruncatedText
                                  value={label}
                                  className={cn(
                                    "text-xs",
                                    stale && "line-through",
                                    unread && !stale ? "text-foreground" : "text-subtle-foreground",
                                  )}
                                />
                              )}
                            </span>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <time
                                  dateTime={new Date(event.timestamp).toISOString()}
                                  className="text-xs text-muted-foreground"
                                >
                                  {formatRelativeTime(event.timestamp)}
                                </time>
                              </TooltipTrigger>
                              <TooltipContent>{fullTime}</TooltipContent>
                            </Tooltip>
                            <span id={fullTimeId} className="sr-only">{fullTime}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => onDismiss(e, event.id)}
                          aria-label="Dismiss notification"
                          className="shrink-0 self-center rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100"
                        >
                          <X className="size-3" />
                        </button>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
    </>
  );
}
