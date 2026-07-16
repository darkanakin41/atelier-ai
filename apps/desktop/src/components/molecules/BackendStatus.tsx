import { StatusDot } from "@/components/atoms/StatusDot";
import { useBackend } from "@/store/backend";
import { cn } from "@/lib/utils";

type BackendStatusProps = {
  collapsed: boolean;
  onOpenSettings: () => void;
};

function hostFromUrl(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function BackendStatus({ collapsed, onOpenSettings }: BackendStatusProps) {
  const online = useBackend((s) => s.online);
  const url = useBackend((s) => s.url);

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onOpenSettings}
        title={online ? `Backend: Connected (${url})` : "Backend: Disconnected"}
        aria-label={online ? `Backend: Connected (${url})` : "Backend: Disconnected"}
        className="rounded p-1.5 text-muted-foreground/50 transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <StatusDot status={online ? "working" : "idle"} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpenSettings}
      title={online ? `Backend: Connected (${url})` : "Backend: Disconnected"}
      className={cn(
        "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors",
        "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
      )}
    >
      <StatusDot status={online ? "working" : "idle"} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="font-mono text-[9px] font-medium tracking-[0.2em] uppercase">
          {online ? "Connected" : "Disconnected"}
        </span>
        <span className="truncate font-mono text-[8px] text-muted-foreground/40">
          {hostFromUrl(url)}
        </span>
      </div>
    </button>
  );
}
