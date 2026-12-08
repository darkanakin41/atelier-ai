import { Download, Plus, Server } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  onAddMachine: () => void;
  onImport: () => void;
};

export function NoRemoteMachines({ onAddMachine, onImport }: Props) {
  return (
    <div className="mx-1 my-4 flex flex-col items-start gap-3 rounded-lg border border-dashed border-faint-foreground px-4 py-6">
      <Server className="size-6 text-muted-foreground" aria-hidden="true" />
      <h3 className="text-sm font-semibold">No remote machines yet</h3>
      <p className="text-xs text-muted-foreground">
        Add an SSH machine to run agents on it. Atelier opens workspaces there over SSH.
      </p>
      <Button size="sm" onClick={onAddMachine} className="gap-1.5">
        <Plus className="size-3.5" aria-hidden="true" />
        Add machine
      </Button>
      <Button size="sm" variant="outline" onClick={onImport} className="gap-1.5">
        <Download className="size-3.5" aria-hidden="true" />
        Import from ~/.ssh/config
      </Button>
    </div>
  );
}
