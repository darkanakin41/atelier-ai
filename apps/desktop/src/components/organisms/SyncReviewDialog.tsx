import { useState, type FormEvent } from "react";
import { Info, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SyncReviewItem } from "@/components/molecules/SyncReviewItem";
import { plural } from "@/lib/machineList";
import { stepDetail, type SyncStep } from "@/lib/profileDrift";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machineName: string;
  // undefined = this machine.
  host?: string;
  profileName: string;
  steps: SyncStep[];
  // Differences Atelier can't fix here, shown so the list is complete.
  notes: { key: string; title: string; detail: string }[];
  liveSessions: number;
  onConfirm: (steps: SyncStep[]) => void;
};

// Mount it with a fresh key per review so the ticks start from "all".
export function SyncReviewDialog({
  open,
  onOpenChange,
  machineName,
  host,
  profileName,
  steps,
  notes,
  liveSessions,
  onConfirm,
}: Props) {
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const chosen = steps.filter((s) => !unticked.has(s.id));
  const updatesAgents = chosen.some((s) => s.kind === "agent");
  const replaces = chosen.some((s) => s.kind === "connector" && s.accounts.some((a) => a.replace));

  function toggle(id: string, checked: boolean) {
    setUnticked((current) => {
      const next = new Set(current);
      if (checked) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen.length > 0) onConfirm(chosen);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4 sm:max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              Sync {machineName} to {profileName}
            </DialogTitle>
            <DialogDescription>
              Atelier runs these commands {host ? `on ${machineName} over SSH` : "on this machine"}, one at a time.{" "}
              {replaces
                ? "A connector that differs is removed, then added again; nothing else is removed."
                : "Nothing is removed."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
            {steps.map((step) => (
              <SyncReviewItem
                key={step.id}
                title={step.title}
                detail={stepDetail(step)}
                monospace={step.kind !== "auto-updater"}
                checked={!unticked.has(step.id)}
                onCheckedChange={(checked) => toggle(step.id, checked)}
              />
            ))}
            {notes.map((note) => (
              <SyncReviewItem
                key={note.key}
                title={note.title}
                detail={note.detail}
                monospace={false}
                checked={false}
                disabled
                onCheckedChange={() => {}}
              />
            ))}
            {updatesAgents && liveSessions > 0 && (
              <p className="flex items-start gap-2 rounded-lg border border-sky/30 px-4 py-3 text-sm">
                <Info className="mt-0.5 size-4 shrink-0 text-sky" aria-hidden="true" />
                {plural(liveSessions, "session")} {liveSessions === 1 ? "is" : "are"} running on {machineName}. Running
                sessions keep the version they started with until you restart them.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="gap-1.5" disabled={chosen.length === 0}>
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Sync {plural(chosen.length, "item")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
