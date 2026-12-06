import { useState } from "react";
import { ChevronDown, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FormRow, formRowLabelId } from "@/components/molecules/FormRow";
import { AgentPicker } from "@/components/molecules/AgentPicker";
import { AddFolderButton } from "@/components/molecules/AddFolderButton";
import { AgentInstallHint } from "@/components/molecules/AgentInstallHint";
import { OnboardingTips } from "@/components/molecules/OnboardingTips";
import { RemoteFolderForm } from "@/components/molecules/RemoteFolderForm";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useAgentAvailability, isAgentAvailable, availableAgentIds } from "@/store/agentAvailability";
import { AGENTS, type AgentId } from "@/lib/agents";
import { OPEN_FOLDER_LABEL } from "@/lib/openFolderWorkspace";

type Props = {
  onOpenFolder: (agentId: AgentId) => void;
  onOpenRemoteFolder: (host: string, folder: string, agentId: AgentId) => void;
  onImportWorkspace: () => void;
  onAddSshHost: () => void;
};

export function DashboardFirstRun({ onOpenFolder, onOpenRemoteFolder, onImportWorkspace, onAddSshHost }: Props) {
  const sshHosts = useSshHosts((s) => s.hosts);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const settingsLoaded = useSettings((s) => s.loaded);
  const tipsDismissed = useSettings((s) => s.onboardingTipsDismissed);
  const updateSettings = useSettings((s) => s.update);
  const availability = useAgentAvailability((s) => s.availability);
  const recheck = useAgentAvailability((s) => s.recheck);
  // Derived rather than seeded: settings load async and first run can mount
  // before they do, which would otherwise pin the built-in default.
  const [pickedAgentId, setPickedAgentId] = useState<AgentId>();
  const agentId = pickedAgentId ?? defaultAgentId;
  const [pickingHost, setPickingHost] = useState<string | undefined>(undefined);

  // isAgentAvailable treats "not probed yet" as available, so none of this
  // flashes before the bootstrap install check resolves, and it stays put
  // (rather than blinking out) while a recheck is in flight.
  const defaultAgentMissing = !isAgentAvailable(availability, defaultAgentId);
  const installedAgents = availableAgentIds(availability);
  const selectedAgentMissing = !isAgentAvailable(availability, agentId);

  function closeRemotePicker() {
    setPickingHost(undefined);
  }

  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Atelier</h1>
        <p className="font-mono text-xs text-muted-foreground">
          Pick a folder. Atelier starts {AGENTS[agentId].label} in it.
        </p>
        <p className="max-w-sm font-mono text-xs text-subtle-foreground">
          A project groups folders, a workspace launches an agent in one, and a session is a pane.
        </p>
      </div>

      {defaultAgentMissing && (
        <AgentInstallHint
          agentId={defaultAgentId}
          otherAgentAvailable={installedAgents.length > 0}
          onRecheck={recheck}
        />
      )}
      {defaultAgentMissing && installedAgents.length > 0 && (
        <div className="w-full text-left">
          <FormRow label="AGENT" htmlFor="first-run-agent" groupLabel>
            <AgentPicker
              variant="grid"
              selectedId={agentId}
              onSelect={setPickedAgentId}
              aria-labelledby={formRowLabelId("first-run-agent")}
            />
          </FormRow>
        </div>
      )}

      <div className="flex flex-col items-center gap-1.5">
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <Button
            onClick={() => onOpenFolder(agentId)}
            disabled={selectedAgentMissing}
            aria-describedby={selectedAgentMissing ? "first-run-open-hint" : undefined}
            className="w-fit gap-1.5"
          >
            <FolderOpen className="size-3.5" />
            {OPEN_FOLDER_LABEL}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="w-fit gap-1.5">
                More
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="center">
              <DropdownMenuItem onSelect={onImportWorkspace}>Import workspace…</DropdownMenuItem>
              {sshHosts.length === 0 && (
                <DropdownMenuItem onSelect={onAddSshHost}>Add an SSH host…</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {selectedAgentMissing && (
          <p id="first-run-open-hint" className="font-mono text-xs text-subtle-foreground">
            {installedAgents.length > 0
              ? "Pick an installed agent to open a local folder."
              : `Install ${AGENTS[agentId].label} to open a local folder.`}
          </p>
        )}
      </div>

      {sshHosts.length > 0 && (
        <div className="flex w-full flex-col gap-1.5 text-left">
          {pickingHost ? (
            <>
              <RemoteFolderForm
                host={pickingHost}
                onSelect={(folder) => {
                  onOpenRemoteFolder(pickingHost, folder, defaultAgentId);
                  closeRemotePicker();
                }}
                onCancel={closeRemotePicker}
              />
              <p className="font-mono text-xs text-subtle-foreground">
                Starts {AGENTS[defaultAgentId].label} on {pickingHost}.
              </p>
            </>
          ) : (
            sshHosts.map((h) => (
              <AddFolderButton
                key={h.alias}
                label={`Open a folder on ${h.alias}…`}
                onClick={() => setPickingHost(h.alias)}
              />
            ))
          )}
        </div>
      )}

      {settingsLoaded && !tipsDismissed && (
        <div className="w-full">
          <OnboardingTips onDismiss={() => void updateSettings({ onboardingTipsDismissed: true })} />
        </div>
      )}
    </div>
  );
}
