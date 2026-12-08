import { useState } from "react";
import { Layers, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TextField } from "@/components/molecules/TextField";
import { SectionCard } from "@/components/molecules/SectionCard";
import { ProfileAgentRow } from "@/components/molecules/ProfileAgentRow";
import { AGENTS, type AgentId } from "@/lib/agents";
import { plural } from "@/lib/machineList";
import {
  agentsNotInProfile,
  profileChanges,
  profileDraftError,
  profileUsage,
  joinNames,
  type MachineProfile,
} from "@/lib/machineProfiles";
import type { AgentVersionRule } from "@/lib/agentInstall";

const HEADER = "px-4 py-2 text-left font-mono text-micro font-medium tracking-[0.08em] text-subtle-foreground uppercase";

type Props = {
  // Mount it with key={profile.id}: the draft starts from the saved profile.
  profile: MachineProfile;
  others: MachineProfile[];
  machineNames: string[];
  onSave: (profile: MachineProfile) => Promise<void>;
  onDelete: () => void;
};

export function ProfileEditor({ profile, others, machineNames, onSave, onDelete }: Props) {
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const changes = profileChanges(profile, draft);
  const error = profileDraftError(draft, others);
  const addable = agentsNotInProfile(draft);
  const claudePinned = draft.agents.some((a) => a.agentId === "claude" && a.rule.kind === "pinned");

  function setRule(agentId: AgentId, rule: AgentVersionRule) {
    setDraft((d) => ({ ...d, agents: d.agents.map((a) => (a.agentId === agentId ? { ...a, rule } : a)) }));
  }

  async function save() {
    setSaving(true);
    const cleaned: MachineProfile = {
      ...draft,
      name: draft.name.trim(),
      agents: draft.agents.map((a) => (a.rule.kind === "pinned" ? { ...a, rule: { ...a.rule, version: a.rule.version.trim() } } : a)),
    };
    try {
      await onSave(cleaned);
      setDraft(cleaned);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex items-center gap-3 px-6 py-4">
        <Layers className="size-6 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-semibold">{profile.name}</h2>
          <p className="truncate text-xs text-subtle-foreground">{profileUsage(machineNames)}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`More actions for ${profile.name}`}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              Delete profile
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">
          <TextField label="Name" value={draft.name} onChange={(name) => setDraft((d) => ({ ...d, name }))} />
          <TextField
            label="Description"
            value={draft.description}
            placeholder="What this kind of machine is for"
            onChange={(description) => setDraft((d) => ({ ...d, description }))}
          />
        </div>

        <SectionCard
          title="Agents"
          actions={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className="gap-1.5" disabled={addable.length === 0}>
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add agent
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {addable.map((agentId) => (
                  <DropdownMenuItem
                    key={agentId}
                    onSelect={() => setDraft((d) => ({ ...d, agents: [...d.agents, { agentId, rule: { kind: "latest" } }] }))}
                  >
                    {AGENTS[agentId].label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          }
        >
          {draft.agents.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">No agents yet. Add the agent CLIs a machine with this profile should have.</p>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={`${HEADER} w-48`}>Agent</th>
                  <th scope="col" className={`${HEADER} w-72`}>Version</th>
                  <th scope="col" className={HEADER}>Install with</th>
                  <th scope="col" className="w-10">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {draft.agents.map(({ agentId, rule }) => (
                  <ProfileAgentRow
                    key={agentId}
                    agentId={agentId}
                    rule={rule}
                    changed={changes.agents.includes(agentId)}
                    onRuleChange={(next) => setRule(agentId, next)}
                    onRemove={() => setDraft((d) => ({ ...d, agents: d.agents.filter((a) => a.agentId !== agentId) }))}
                  />
                ))}
              </tbody>
            </table>
          )}
        </SectionCard>
        <p className="text-xs text-subtle-foreground">
          Latest and Stable count as in sync once the agent is installed; use Update on the Agents tab to fetch a newer
          release. Pinned compares the exact version.
          {claudePinned && " Pinning Claude Code also turns off its auto-updater in every account on the machine."}
        </p>
      </div>

      {(changes.count > 0 || error) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-6 py-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground" role={error ? "alert" : undefined}>
            {error ? (
              <span className="text-destructive">{error}</span>
            ) : (
              `${plural(changes.count, "unsaved change")}. Saving changes what ${
                machineNames.length > 0 ? joinNames(machineNames) : "its machines"
              } should have; nothing installs until you sync.`
            )}
          </p>
          <Button variant="ghost" onClick={() => setDraft(profile)} disabled={saving || changes.count === 0}>
            Discard
          </Button>
          <Button onClick={() => void save()} disabled={saving || !!error || changes.count === 0}>
            {saving ? "Saving…" : "Save profile"}
          </Button>
        </div>
      )}
    </div>
  );
}
