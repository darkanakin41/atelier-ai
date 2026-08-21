import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/atoms/IconButton";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type EnvRow = { key: string; value: string };

function rowsFromEnv(env: Record<string, string> | undefined): EnvRow[] {
  return Object.entries(env ?? {}).map(([key, value]) => ({ key, value }));
}

type Props = {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function WorkspaceEnvDialog({ workspace, open, onOpenChange }: Props) {
  const updateConfig = useWorkspaces((s) => s.updateConfig);
  const [rows, setRows] = useState<EnvRow[]>(() => rowsFromEnv(workspace.env));

  useEffect(() => {
    if (open) setRows(rowsFromEnv(workspace.env));
  }, [open, workspace.env]);

  function updateRow(index: number, patch: Partial<EnvRow>) {
    setRows((rs) => rs.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function removeRow(index: number) {
    setRows((rs) => rs.filter((_, i) => i !== index));
  }

  async function save() {
    const env = Object.fromEntries(
      rows.map((r) => [r.key.trim(), r.value]).filter(([key]) => key.length > 0),
    );
    await updateConfig(workspace.id, { env, setup: workspace.setup, run: workspace.run });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Environment variables
          </DialogTitle>
          <p className="font-mono text-micro text-muted-foreground">
            Applied to every session launched in this workspace.
          </p>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <Input
                id={`workspace-env-key-${i}`}
                aria-label={`Environment variable ${i + 1} name`}
                value={row.key}
                onChange={(e) => updateRow(i, { key: e.target.value })}
                placeholder="KEY"
                className="font-mono text-xs"
              />
              <Input
                id={`workspace-env-value-${i}`}
                aria-label={`Environment variable ${i + 1} value`}
                value={row.value}
                onChange={(e) => updateRow(i, { value: e.target.value })}
                placeholder="value"
                className="font-mono text-xs"
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton icon={Trash2} label="Remove variable" size="md" onClick={() => removeRow(i)} />
                </TooltipTrigger>
                <TooltipContent>Remove variable</TooltipContent>
              </Tooltip>
            </div>
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={() => setRows((rs) => [...rs, { key: "", value: "" }])}
            className="self-start"
          >
            <Plus className="size-3" />
            Add variable
          </Button>
        </div>

        <DialogFooter>
          <Button onClick={() => void save()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
