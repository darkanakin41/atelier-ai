import { Copy, RefreshCw } from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DriftRow } from "@/components/molecules/DriftRow";
import { SectionCard } from "@/components/molecules/SectionCard";
import { SyncStatusChip } from "@/components/molecules/SyncStatusChip";
import type { SyncStep } from "@/lib/profileDrift";
import type { SyncRun, SyncStepRun } from "@/store/machineSync";

const SECTIONS: Record<SyncStep["kind"], string> = { agent: "Agent", connector: "Connector", "auto-updater": "Setting" };

type Props = {
  run: SyncRun;
  onRetry: (stepId: string) => void;
};

function stepDetail(entry: SyncStepRun, index: number): string | undefined {
  switch (entry.status) {
    case "queued":
      return index === 0 ? "Waits to start" : "Waits for the step above";
    case "running":
      return entry.lastLine ?? "Starting…";
    case "done":
      return entry.lastLine;
    case "cancelled":
      return "Cancelled before it started";
    case "failed":
      return undefined;
  }
}

function copyCommand(command: string) {
  writeText(command)
    .then(() => toast.success("Command copied"))
    .catch(() => toast.error("Couldn't copy the command"));
}

/** The steps of a machine's sync, with the output of each failure. */
export function MachineSyncRunCard({ run, onRetry }: Props) {
  return (
    <SectionCard title={`Differences from ${run.profileName}`}>
      <ul aria-live="polite">
        {run.steps.map((entry, index) => {
          const command = entry.command ?? entry.step.command;
          return (
            <DriftRow
              key={entry.step.id}
              section={SECTIONS[entry.step.kind]}
              title={entry.step.title}
              detail={
                entry.status === "failed" ? (
                  <span className="text-destructive">{entry.error}</span>
                ) : (
                  stepDetail(entry, index) && <span className="font-mono">{stepDetail(entry, index)}</span>
                )
              }
              trailing={
                entry.status === "failed" ? (
                  <div className="flex flex-col items-stretch gap-1">
                    <Button size="sm" variant="outline" className="gap-1.5" onClick={() => onRetry(entry.step.id)}>
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      Retry
                    </Button>
                    <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => copyCommand(command)}>
                      <Copy className="size-3.5" aria-hidden="true" />
                      Copy command
                    </Button>
                  </div>
                ) : (
                  <SyncStatusChip status={entry.status} label={entry.status === "running" ? "Running" : undefined} />
                )
              }
            >
              {entry.status === "failed" && (
                <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted/50 px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words text-muted-foreground">
                  {`$ ${command}`}
                  {entry.output ? `\n${entry.output}` : ""}
                </pre>
              )}
            </DriftRow>
          );
        })}
      </ul>
    </SectionCard>
  );
}
