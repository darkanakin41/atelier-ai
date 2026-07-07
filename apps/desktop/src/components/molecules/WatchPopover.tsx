import { useState } from "react";
import { Eye } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { useBackend } from "@/store/backend";
import { localStreamSessionIds } from "@/lib/ptyStreaming";
import type { Session as BackendSession } from "@atelier/shared";

export function WatchPopover({
  workspaceId,
  onWatch,
}: {
  workspaceId: string;
  onWatch: (sessionId: string) => void;
}) {
  const client = useBackend((s) => s.client);
  const [open, setOpen] = useState(false);
  const [sessions, setSessions] = useState<BackendSession[]>([]);
  const [loading, setLoading] = useState(false);

  async function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) return;
    setLoading(true);
    try {
      const all = await client.getSessions(workspaceId);
      setSessions(all.filter((s) => s.exitedAt === null && !localStreamSessionIds.has(s.id)));
    } catch {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" title="Watch a live session" aria-label="Watch a live session">
          <Eye className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 flex flex-col gap-2" align="end">
        {loading && <p className="text-xs text-muted-foreground">Loading…</p>}
        {!loading && sessions.length === 0 && (
          <p className="text-xs text-muted-foreground">No live sessions to watch</p>
        )}
        {!loading &&
          sessions.map((s) => (
            <Button
              key={s.id}
              variant="ghost"
              size="sm"
              className="justify-start font-mono text-xs"
              onClick={() => {
                onWatch(s.id);
                setOpen(false);
              }}
            >
              {s.id}
            </Button>
          ))}
      </PopoverContent>
    </Popover>
  );
}
