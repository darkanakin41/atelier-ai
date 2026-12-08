import { useEffect, useRef, useState } from "react";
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
import { AccountPicker } from "@/components/molecules/AccountPicker";
import { ButtonWithReason } from "@/components/molecules/ButtonWithReason";
import { useSshHosts } from "@/store/sshHosts";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { useWorkspaces } from "@/store/workspaces";
import { createWorkspaceFromDraft } from "@/lib/openFolderWorkspace";
import { useWorktreeDraft } from "@/lib/useWorktreeDraft";
import { repoRootOf, worktreePathError } from "@/lib/worktreePath";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import { machineDefaults } from "@/lib/machineDefaults";
import { parseError } from "@/lib/error";
import type { AgentId, LaunchOptions } from "@/lib/agents";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLaunch: (workspaceId: string, options: LaunchOptions) => void;
  // Context the dialog was opened from: the current project (preselected and
  // pre-filled with its machine + first folder) and/or machine.
  projectId?: string;
  defaultHost?: string;
};

export function NewWorkspaceDialog({ open, onOpenChange, onLaunch, projectId: initialProjectId, defaultHost }: Props) {
  const hosts = useSshHosts((s) => s.hosts);
  const projects = useProjects((s) => s.projects);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const localWorkspaceRoot = useSettings((s) => s.localWorkspaceRoot);
  const globalLaunchDefaults = useSettings((s) => s.defaultLaunchOptions);
  const createWorkspace = useWorkspaces((s) => s.create);
  const [projectId, setProjectId] = useState<string | undefined>(initialProjectId);
  const [host, setHost] = useState<string>();
  const [folder, setFolder] = useState("");
  const [pickedAgentId, setPickedAgentId] = useState<AgentId>();
  const machine = machineDefaults(host, hosts, { defaultAgentId, localWorkspaceRoot });
  const agentId = pickedAgentId ?? machine.agentId;
  const [launchOptions, setLaunchOptions] = useState<LaunchOptions>({});
  const [launching, setLaunching] = useState(false);
  // The state alone can't stop a second click landing before the re-render.
  const launchingRef = useRef(false);

  const project = projects.find((p) => p.id === projectId);
  const contextProject = projects.find((p) => p.id === initialProjectId);

  // Keyed by host + folder so a result for an earlier pick is never mistaken for the current one.
  const [repoCheck, setRepoCheck] = useState<{ key: string; root: string | null } | null>(null);
  const repoKey = `${host ?? ""}\n${folder}`;
  const checkingRepo = !!folder && repoCheck?.key !== repoKey;
  const repoRoot = !checkingRepo && repoCheck ? repoCheck.root : null;
  const worktree = useWorktreeDraft(repoRoot ?? "");
  const resetWorktree = worktree.reset;

  useEffect(() => {
    if (!folder) return;
    let cancelled = false;
    readGitRepoInfo(folder, host)
      .then((info) => info.isRepo ? repoRootOf(folder, info.repoPrefix) : null)
      // An unreadable repo just means no worktree option: the folder still opens.
      .catch(() => null)
      .then((root) => {
        if (!cancelled) setRepoCheck({ key: repoKey, root });
      });
    return () => {
      cancelled = true;
    };
  }, [folder, host, repoKey]);

  useEffect(() => {
    resetWorktree();
  }, [folder, resetWorktree]);

  useEffect(() => {
    if (!open) return;
    setProjectId(initialProjectId);
    setHost(contextProject?.host ?? defaultHost);
    setFolder(contextProject?.folders[0] ?? "");
    setPickedAgentId(contextProject?.defaultAgentId);
    setLaunchOptions({});
    setLaunching(false);
    resetWorktree();
    // Only reseed when the dialog opens or its context changes — not on every
    // projects-store tick, or a user's in-progress edit would be clobbered.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialProjectId, defaultHost, contextProject?.id]);

  const branch = repoRoot ? worktree.branch.trim() : "";
  const worktreePath = worktree.path.trim();
  const disabledReason = !folder
    ? "Pick a folder"
    : checkingRepo
      ? "Checking repository…"
      : branch && !worktreePath
        ? "Enter a worktree path"
        : branch
          ? worktreePathError(worktreePath, host)
          : null;

  function changeProject(next: string) {
    const picked = projects.find((p) => p.id === next);
    setProjectId(picked?.id);
    setHost(picked?.host);
    setFolder(picked?.folders[0] ?? "");
    setLaunchOptions({ accountId: undefined });
    if (picked) setPickedAgentId(picked.defaultAgentId);
  }

  function changeHost(next: string | undefined) {
    setHost(next);
    setFolder("");
    // Account ids belong to one machine.
    setLaunchOptions((o) => ({ ...o, accountId: undefined }));
  }

  async function launch() {
    if (disabledReason || launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    try {
      const id = await createWorkspaceFromDraft(
        {
          folder,
          remoteHost: host,
          agentId,
          projectId: project?.id,
          worktree: branch && repoRoot ? { branch, path: worktreePath, repoRoot } : undefined,
        },
        createWorkspace,
      );
      onOpenChange(false);
      onLaunch(id, launchOptions);
    } catch (err) {
      toast.error("Couldn't create workspace", { description: parseError(err) });
    } finally {
      launchingRef.current = false;
      setLaunching(false);
    }
  }

  return (
    // Not dismissable mid-launch, so an in-flight launch can't land on (and
    // close) a dialog the user has since reopened for something else.
    <Dialog open={open} onOpenChange={(next) => { if (!launchingRef.current) onOpenChange(next); }}>
      <DialogContent
        className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-lg"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.defaultPrevented) return;
          const target = event.target as HTMLElement;
          if (target.tagName !== "INPUT") return;
          event.preventDefault();
          void launch();
        }}
      >
        <DialogHeader>
          <DialogTitle className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            New workspace
          </DialogTitle>
          <DialogDescription className="font-mono text-xs">
            A workspace is one folder plus one agent. Pick a project, a machine and a folder, then launch.
          </DialogDescription>
        </DialogHeader>

        {projects.length > 0 && (
          <FormRow label="PROJECT" htmlFor="new-workspace-project">
            <select
              id="new-workspace-project"
              value={projectId ?? ""}
              onChange={(event) => changeProject(event.target.value)}
              className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus-ring"
            >
              <option value="">No project — use the folder's own</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </FormRow>
        )}

        <FormRow label="MACHINE" htmlFor="new-workspace-machine" groupLabel={!!project}>
          {project ? (
            <p className="font-mono text-xs text-muted-foreground">{project.host ?? "This machine"}</p>
          ) : (
            <MachineSelect
              id="new-workspace-machine"
              host={host}
              hosts={hosts.map((h) => h.alias)}
              onChange={changeHost}
            />
          )}
        </FormRow>

        <FormRow label="FOLDER" htmlFor="new-workspace-folder" groupLabel>
          <WorkspaceFolderField
            host={host}
            folder={folder}
            startPath={machine.workspaceRoot}
            onChange={setFolder}
            aria-labelledby={formRowLabelId("new-workspace-folder")}
          />
        </FormRow>

        {checkingRepo && (
          <p className="font-mono text-xs text-subtle-foreground">Checking repository…</p>
        )}
        {repoRoot && (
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
          {agentId === "claude" && (
            <AccountPicker
              remoteHost={host}
              value={launchOptions.accountId}
              onChange={(accountId) => setLaunchOptions({ ...launchOptions, accountId })}
            />
          )}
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
