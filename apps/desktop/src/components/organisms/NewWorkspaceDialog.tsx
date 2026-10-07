import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { MachineSelect } from "@/components/molecules/MachineSelect";
import { WorkspaceFolderField } from "@/components/molecules/WorkspaceFolderField";
import { WorktreeFields } from "@/components/molecules/WorktreeFields";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { CollapsibleSection } from "@/components/molecules/CollapsibleSection";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useWorkspaces } from "@/store/workspaces";
import { createWorkspaceFromDraft } from "@/lib/openFolderWorkspace";
import { useWorktreeDraft } from "@/lib/useWorktreeDraft";
import { parseError } from "@/lib/error";
import type { AgentId, LaunchOptions } from "@/lib/agents";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLaunch: (workspaceId: string, options: LaunchOptions) => void;
};

export function NewWorkspaceDialog({ open, onOpenChange, onLaunch }: Props) {
  const hosts = useSshHosts((s) => s.hosts);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const globalLaunchDefaults = useSettings((s) => s.defaultLaunchOptions);
  const createWorkspace = useWorkspaces((s) => s.create);
  const [host, setHost] = useState<string>();
  const [folder, setFolder] = useState("");
  const [pickedAgentId, setPickedAgentId] = useState<AgentId>();
  const agentId = pickedAgentId ?? defaultAgentId;
  const [launchOptions, setLaunchOptions] = useState<LaunchOptions>({});
  const [launching, setLaunching] = useState(false);
  const worktree = useWorktreeDraft(folder);
  const resetWorktree = worktree.reset;

  useEffect(() => {
    if (!open) return;
    setHost(undefined);
    setFolder("");
    setPickedAgentId(undefined);
    setLaunchOptions({});
    resetWorktree();
  }, [open, resetWorktree]);

  const branch = worktree.branch.trim();
  const worktreePath = worktree.path.trim();
  const disabledReason = !folder
    ? "Pick a folder"
    : branch && !worktreePath
      ? "Enter a worktree path"
      : null;

  function changeHost(next: string | undefined) {
    setHost(next);
    setFolder("");
  }

  async function launch() {
    if (disabledReason || launching) return;
    setLaunching(true);
    try {
      const id = await createWorkspaceFromDraft(
        { folder, remoteHost: host, agentId, worktree: branch ? { branch, path: worktreePath } : undefined },
        createWorkspace,
      );
      onOpenChange(false);
      onLaunch(id, launchOptions);
    } catch (err) {
      toast.error("Couldn't create workspace", { description: parseError(err) });
    } finally {
      setLaunching(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            New workspace
          </DialogTitle>
          <DialogDescription className="font-mono text-micro">
            Pick a machine and a folder, then launch an agent in it.
          </DialogDescription>
        </DialogHeader>

        <FormRow label="MACHINE" htmlFor="new-workspace-machine">
          <MachineSelect
            id="new-workspace-machine"
            host={host}
            hosts={hosts.map((h) => h.alias)}
            onChange={changeHost}
          />
        </FormRow>

        <FormRow label="FOLDER" htmlFor="new-workspace-folder" groupLabel>
          <WorkspaceFolderField
            host={host}
            folder={folder}
            onChange={setFolder}
            aria-labelledby={formRowLabelId("new-workspace-folder")}
          />
        </FormRow>

        {folder && (
          <section className="flex flex-col gap-1.5">
            <Eyebrow as="h3" tone="field">
              New worktree (optional)
            </Eyebrow>
            <WorktreeFields
              branch={worktree.branch}
              path={worktree.path}
              onBranchChange={worktree.setBranch}
              onPathChange={worktree.setPath}
            />
          </section>
        )}

        <FormRow label="AGENT" htmlFor="new-workspace-agent" groupLabel>
          <AgentPicker
            variant="grid"
            selectedId={agentId}
            onSelect={setPickedAgentId}
            aria-labelledby={formRowLabelId("new-workspace-agent")}
          />
        </FormRow>

        <CollapsibleSection title="Launch options" defaultCollapsed>
          <LaunchControls
            agentId={agentId}
            value={launchOptions}
            onChange={setLaunchOptions}
            inheritedGlobal={globalLaunchDefaults}
          />
        </CollapsibleSection>

        <ButtonWithReason
          disabled={!!disabledReason || launching}
          disabledReason={disabledReason}
          onClick={() => void launch()}
        >
          Launch
        </ButtonWithReason>
      </DialogContent>
    </Dialog>
  );
}
