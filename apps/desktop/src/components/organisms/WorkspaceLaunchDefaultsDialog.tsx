import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import type { LaunchOptions } from "@/lib/agents";

type Props = {
  workspace: Workspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function WorkspaceLaunchDefaultsDialog({ workspace, open, onOpenChange }: Props) {
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const project = useProjects((s) => s.projects.find((p) => p.id === workspace.projectId));
  const globalDefaults = useSettings((s) => s.defaultLaunchOptions);
  const [value, setValue] = useState<LaunchOptions>(() => workspace.launchDefaults ?? {});

  useEffect(() => {
    if (open) setValue(workspace.launchDefaults ?? {});
  }, [open, workspace.launchDefaults]);

  async function save() {
    await updateLaunchDefaults(workspace.id, value);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-4">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Launch defaults
          </DialogTitle>
          <p className="font-mono text-micro text-muted-foreground">
            Applied to every new session launched in this workspace.
          </p>
        </DialogHeader>

        <LaunchControls
          agentId={workspace.agentId}
          value={value}
          onChange={setValue}
          inheritedProject={project?.launchDefaults}
          inheritedGlobal={globalDefaults}
        />

        <DialogFooter>
          <Button onClick={() => void save()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
