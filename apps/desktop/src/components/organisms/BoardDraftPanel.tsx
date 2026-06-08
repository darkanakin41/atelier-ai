import { useEffect, useState } from "react";
import type { Connection } from "@atelier/shared";
import { useBackend } from "@/store/backend";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BoardView } from "@/components/organisms/BoardView";

export function BoardDraftPanel() {
  const client = useBackend((s) => s.client);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [connectionId, setConnectionId] = useState<string>("");

  useEffect(() => {
    client
      .getConnections()
      .then((rows) => {
        setConnections(rows);
        setConnectionId((id) => (rows.some((c) => c.id === id) ? id : ""));
      })
      .catch(() => setConnections([]));
  }, [client]);

  return (
    <div className="mt-5 flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex max-w-xs flex-col gap-1.5">
        <Label htmlFor="board-connection" className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Connection
        </Label>
        {connections.length === 0 ? (
          <p className="text-xs text-muted-foreground/50">
            No connections — add one in Settings → Integrations.
          </p>
        ) : (
          <Select value={connectionId} onValueChange={setConnectionId}>
            <SelectTrigger id="board-connection" className="w-full">
              <SelectValue placeholder="Pick a connection…" />
            </SelectTrigger>
            <SelectContent>
              {connections.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {connectionId && (
        <div className="min-h-0 flex-1 overflow-hidden rounded border border-border">
          <BoardView mode="draft" initialConnectionId={connectionId} />
        </div>
      )}
    </div>
  );
}
