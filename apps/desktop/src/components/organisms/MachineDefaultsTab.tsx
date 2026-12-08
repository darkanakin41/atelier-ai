import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { FormRow } from "@/components/molecules/FormRow";
import { SectionCard } from "@/components/molecules/SectionCard";
import { AGENTS, type AgentId } from "@/lib/agents";
import { useSettings } from "@/store/settings";
import { useSshHosts, type RegisteredSshHost } from "@/store/sshHosts";

const GLOBAL_DEFAULT = "global";
const AGENT_IDS = Object.keys(AGENTS) as AgentId[];

type Props = {
  // undefined = this machine.
  host?: RegisteredSshHost;
};

export function MachineDefaultsTab({ host }: Props) {
  const globalAgentId = useSettings((s) => s.defaultAgentId);
  const localRoot = useSettings((s) => s.localWorkspaceRoot);
  const updateSettings = useSettings((s) => s.update);
  const updateHost = useSshHosts((s) => s.updateHost);
  const savedRoot = (host ? host.workspaceRoot : localRoot) ?? "";
  const [rootDraft, setRootDraft] = useState(savedRoot);

  const agentValue = host ? (host.defaultAgentId ?? GLOBAL_DEFAULT) : globalAgentId;

  function changeAgent(value: string) {
    if (!host) void updateSettings({ defaultAgentId: value as AgentId });
    else void updateHost(host.alias, { defaultAgentId: value === GLOBAL_DEFAULT ? undefined : (value as AgentId) });
  }

  function saveRoot() {
    const next = rootDraft.trim() || undefined;
    if (next === (savedRoot || undefined)) return;
    if (host) void updateHost(host.alias, { workspaceRoot: next });
    else void updateSettings({ localWorkspaceRoot: next });
  }

  return (
    <SectionCard title="New workspaces on this machine">
      <div className="flex max-w-xl flex-col gap-5 p-4">
        <FormRow
          label="Default agent"
          htmlFor="machine-default-agent"
          helper={
            host
              ? "Preselected in New workspace when this machine is picked."
              : "Also the default for machines that do not set their own. Same setting as Settings → General."
          }
        >
          <Select value={agentValue} onValueChange={changeAgent}>
            <SelectTrigger id="machine-default-agent" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {host && (
                <SelectItem value={GLOBAL_DEFAULT}>Global default ({AGENTS[globalAgentId].label})</SelectItem>
              )}
              {AGENT_IDS.map((id) => (
                <SelectItem key={id} value={id}>
                  {AGENTS[id].label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow
          label="Workspace root folder"
          htmlFor="machine-workspace-root"
          helper="Where the folder picker starts in New workspace. Leave empty to start in the home folder."
        >
          <Input
            id="machine-workspace-root"
            value={rootDraft}
            onChange={(e) => setRootDraft(e.target.value)}
            onBlur={saveRoot}
            onKeyDown={(e) => {
              if (e.key === "Enter") saveRoot();
            }}
            placeholder={host ? "~/src" : "/home/you/src"}
            className="font-mono text-xs"
          />
        </FormRow>
      </div>
    </SectionCard>
  );
}
