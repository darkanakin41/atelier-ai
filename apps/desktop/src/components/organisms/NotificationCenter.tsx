import { useState } from "react";
import { Bell } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useNotifications, useUnreadNotificationCount, type NotificationEvent } from "@/store/notifications";
import { useWorkspaces } from "@/store/workspaces";

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function NotificationCenter() {
  const events = useNotifications((s) => s.events);
  const markAllRead = useNotifications((s) => s.markAllRead);
  const markRead = useNotifications((s) => s.markRead);
  const unreadCount = useUnreadNotificationCount();
  const [open, setOpen] = useState(false);

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) markAllRead();
  }

  function onJump(event: NotificationEvent) {
    markRead(event.id);
    const { open: openWorkspace, focusSession } = useWorkspaces.getState();
    openWorkspace(event.workspaceId);
    if (event.paneId) focusSession(event.workspaceId, event.paneId);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" title="Notifications" aria-label="Notifications" className="relative">
          <Bell className="size-4" />
          {unreadCount > 0 && (
            <span
              className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-destructive px-0.5 text-[9px] font-medium leading-none text-destructive-foreground"
              aria-label={`${unreadCount} unread notifications`}
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 flex flex-col gap-1 p-1.5" align="end">
        {events.length === 0 && (
          <p className="px-1.5 py-2 text-xs text-muted-foreground">No notifications yet</p>
        )}
        {events.map((event) => (
          <button
            key={event.id}
            type="button"
            onClick={() => onJump(event)}
            className="flex flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent"
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className={event.read ? "text-muted-foreground" : "font-medium"}>{event.message}</span>
              <span className="shrink-0 text-[10px] text-muted-foreground">{formatTime(event.timestamp)}</span>
            </span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
