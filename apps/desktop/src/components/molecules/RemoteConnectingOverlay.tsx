import { useEffect, useState } from "react";
import { LoadingSpinner } from "@/components/atoms/LoadingSpinner";
import { Button } from "@/components/ui/button";

const SLOW_CONNECT_HINT_AFTER_S = 10;

type Props = {
  host: string;
  onCancel: () => void;
};

// The backdrop stays pointer-events-none so the pane underneath remains
// interactive — only the card itself (and its Cancel button) takes clicks.
export function RemoteConnectingOverlay({ host, onCancel }: Props) {
  const [elapsedS, setElapsedS] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const id = setInterval(() => setElapsedS(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
      <div
        role="status"
        className="pointer-events-auto flex max-w-sm flex-col items-center gap-2 rounded-md bg-card/95 px-4 py-3 text-center shadow-[var(--elevation-2)]"
      >
        <span className="flex items-center gap-2 font-mono text-xs tracking-wide text-subtle-foreground">
          <LoadingSpinner className="size-3.5" />
          Connecting to {host}… <span className="tabular-nums">{elapsedS}s</span>
        </span>
        {elapsedS >= SLOW_CONNECT_HINT_AFTER_S && (
          <p className="font-mono text-micro text-muted-foreground">
            Still waiting for SSH — check the host is reachable or answer any auth prompt in the pane.
          </p>
        )}
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
