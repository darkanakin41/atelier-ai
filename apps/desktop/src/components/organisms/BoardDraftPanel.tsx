import { useState } from "react";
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
import { EmptyState } from "@/components/atoms/EmptyState";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { ErrorBanner } from "@/components/molecules/ErrorBanner";
import { useAsyncList } from "@/lib/useAsyncList";

export function BoardDraftPanel() {
  const client = useBackend((s) => s.client);
  const { data: connections, status, reload } = useAsyncList<Connection>(() => client.getConnections(), {
    deps: [client],
  });
  const [connectionId, setConnectionId] = useState<string>("");

  const validConnectionId = connections.some((c) => c.id === connectionId) ? connectionId : "";

  return (
    <div className="mt-5 flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex max-w-xs flex-col gap-1.5">
        <Label htmlFor="board-connection" className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground/60 uppercase">
          Connection
        </Label>
        {status === "loading" ? (
          <div className="flex justify-center py-2">
            <LoadingSpinner className="size-4" />
          </div>
        ) : status === "error" ? (
          <ErrorBanner message="Failed to load connections." onDismiss={reload} />
        ) : connections.length === 0 ? (
          <EmptyState
            title="No connections"
            description="Add one in Settings → Integrations."
            className="items-start py-0 text-left"
          />
        ) : (
          <Select value={validConnectionId} onValueChange={setConnectionId}>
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

      {validConnectionId && (
        <div className="min-h-0 flex-1 overflow-hidden rounded border border-border">
          <BoardView mode="draft" initialConnectionId={validConnectionId} />
        </div>
      )}
    </div>
  );
}
