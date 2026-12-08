import { useState } from "react";
import { Layers, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TextField } from "@/components/molecules/TextField";
import { SectionCard } from "@/components/molecules/SectionCard";
import { ProfileAgentRow } from "@/components/molecules/ProfileAgentRow";
import { ProfileConnectorRow } from "@/components/molecules/ProfileConnectorRow";
import { ConnectorDialog } from "@/components/organisms/ConnectorDialog";
import type { ConnectorDefinition } from "@/lib/connectors";
import { AGENTS, type AgentId } from "@/lib/agents";
import { plural } from "@/lib/machineList";
import {
  agentsNotInProfile,
  connectorsNotInProfile,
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
  // The connector catalog the profile picks from.
  catalog: ConnectorDefinition[];
  onSave: (profile: MachineProfile) => Promise<void>;
  // Saves a catalog entry: values go to the keychain, removed names leave it.
  onSaveConnector: (connector: ConnectorDefinition, values: Record<string, string>, removed: string[]) => Promise<void>;
  onDelete: () => void;
};

// undefined connector: a new catalog entry.
type ConnectorEdit = { seq: number; connector?: ConnectorDefinition };

export function ProfileEditor({ profile, others, machineNames, catalog, onSave, onSaveConnector, onDelete }: Props) {
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<ConnectorEdit | null>(null);
  const changes = profileChanges(profile, draft);
  const error = profileDraftError(draft, others, catalog);
  const addable = agentsNotInProfile(draft);
  const addableConnectors = connectorsNotInProfile(draft, catalog);
  const connectors = draft.connectors.map(
    (entry) => catalog.find((c) => c.name === entry.name) ?? null,
  );

  function addConnector(name: string) {
    setDraft((d) => (d.connectors.some((c) => c.name === name) ? d : { ...d, connectors: [...d.connectors, { name }] }));
  }

  async function saveConnector(connector: ConnectorDefinition, values: Record<string, string>, removed: string[]) {
    await onSaveConnector(connector, values, removed);
    addConnector(connector.name);
  }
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

        <SectionCard
          title={
            <span className="inline-flex items-center gap-2">
              Connectors
              <span className="text-xs font-normal text-subtle-foreground">user scope</span>
            </span>
          }
          actions={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="ghost" className="gap-1.5">
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add from catalog
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {addableConnectors.map((c) => (
                  <DropdownMenuItem key={c.name} onSelect={() => addConnector(c.name)}>
                    {c.name}
                  </DropdownMenuItem>
                ))}
                {addableConnectors.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem onSelect={() => setEditing({ seq: (editing?.seq ?? 0) + 1 })}>
                  New connector…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
        >
          {draft.connectors.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              No connectors yet. Add the MCP servers every Claude account on these machines should have.
            </p>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={`${HEADER} w-32`}>Connector</th>
                  <th scope="col" className={HEADER}>Transport and target</th>
                  <th scope="col" className={`${HEADER} w-56`}>Secrets and auth</th>
                  <th scope="col" className="w-20">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {draft.connectors.map(({ name }, i) => {
                  const remove = () => setDraft((d) => ({ ...d, connectors: d.connectors.filter((c) => c.name !== name) }));
                  const connector = connectors[i];
                  return connector ? (
                    <ProfileConnectorRow
                      key={name}
                      connector={connector}
                      changed={changes.connectors.includes(name)}
                      onEdit={() => setEditing({ seq: (editing?.seq ?? 0) + 1, connector })}
                      onRemove={remove}
                    />
                  ) : (
                    <tr key={name} className="h-11 border-b border-border last:border-b-0">
                      <td className="px-4 font-medium">{name}</td>
                      <td colSpan={2} className="px-4 text-xs text-destructive">
                        No longer in the catalog
                      </td>
                      <td className="px-2 text-right">
                        <Button size="sm" variant="ghost" onClick={remove}>
                          Remove
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </SectionCard>
        <p className="text-xs text-subtle-foreground">
          Sync adds each connector to every Claude account on the machine. Removing one from the profile leaves it
          installed; remove it from a machine on its Connectors tab.
        </p>
      </div>

      {editing && (
        <ConnectorDialog
          key={editing.seq}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          initial={editing.connector}
          catalog={catalog}
          onSave={saveConnector}
        />
      )}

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
