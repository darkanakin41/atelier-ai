import { useRef, useState, type KeyboardEvent } from "react";
import { Layers, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/atoms/EmptyState";
import { ProfileListRow } from "@/components/molecules/ProfileListRow";
import { ProfileEditor } from "@/components/organisms/ProfileEditor";
import { nextOptionIndex } from "@/lib/listboxNavigation";
import { plural } from "@/lib/machineList";
import { joinNames, newProfileName, profileSummary } from "@/lib/machineProfiles";
import { updateConnectorSecrets } from "@/lib/connectorIpc";
import { runWithToast } from "@/lib/runWithToast";
import { useConfirm } from "@/lib/useConfirm";
import { useMachineProfiles } from "@/store/machineProfiles";

type Props = {
  // Every machine, keyed like the profile assignments ("local" or an SSH alias).
  machines: { key: string; name: string }[];
};

export function MachineProfilesView({ machines }: Props) {
  const profiles = useMachineProfiles((s) => s.profiles);
  const assignments = useMachineProfiles((s) => s.assignments);
  const createProfile = useMachineProfiles((s) => s.createProfile);
  const saveProfile = useMachineProfiles((s) => s.saveProfile);
  const deleteProfile = useMachineProfiles((s) => s.deleteProfile);
  const catalog = useMachineProfiles((s) => s.connectors);
  const saveConnector = useMachineProfiles((s) => s.saveConnector);
  const [selectedId, setSelectedId] = useState<string | undefined>(profiles[0]?.id);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const { confirm, confirmDialogJsx } = useConfirm();

  const selected = profiles.find((p) => p.id === selectedId) ?? profiles[0];
  const machinesUsing = (profileId: string) =>
    machines.filter((m) => assignments[m.key] === profileId).map((m) => m.name);

  async function create() {
    try {
      const profile = await createProfile(newProfileName(profiles));
      setSelectedId(profile.id);
    } catch (err) {
      console.error(err);
      toast.error("Couldn't create the profile");
    }
  }

  async function remove() {
    if (!selected) return;
    const using = machinesUsing(selected.id);
    const ok = await confirm({
      title: `Delete ${selected.name}?`,
      description:
        using.length > 0
          ? `${joinNames(using)} ${using.length === 1 ? "loses its" : "lose their"} profile. Nothing is uninstalled.`
          : "No machine uses it. Nothing is uninstalled.",
      confirmLabel: "Delete profile",
      destructive: true,
    });
    if (ok) await runWithToast(() => deleteProfile(selected.id), "Profile deleted", "Couldn't delete the profile");
  }

  function move(event: KeyboardEvent<HTMLDivElement>, index: number) {
    const next = nextOptionIndex(event.key, index, profiles.length);
    if (next === null) return;
    event.preventDefault();
    setSelectedId(profiles[next].id);
    rowRefs.current[profiles[next].id]?.focus();
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-lg border border-border bg-card">
      {confirmDialogJsx}
      <div className="flex w-80 shrink-0 flex-col gap-1 border-r border-border p-2 @max-[60rem]:w-58">
        <div className="mb-1 flex items-center gap-2 border-b border-border px-1 pt-1 pb-2">
          <span className="flex-1 text-xs text-subtle-foreground">{plural(profiles.length, "profile")}</span>
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => void create()}>
            <Plus className="size-3.5" aria-hidden="true" />
            New profile
          </Button>
        </div>
        {profiles.length > 0 && (
          <div role="listbox" aria-label="Profiles" className="flex min-h-0 flex-col gap-1 overflow-y-auto">
            {profiles.map((profile, index) => (
              <ProfileListRow
                key={profile.id}
                rowRef={(el) => {
                  rowRefs.current[profile.id] = el;
                }}
                name={profile.name}
                summary={profileSummary(profile)}
                machines={plural(machinesUsing(profile.id).length, "machine")}
                selected={profile.id === selected?.id}
                onSelect={() => setSelectedId(profile.id)}
                onKeyDown={(event) => move(event, index)}
              />
            ))}
          </div>
        )}
      </div>
      {selected ? (
        <ProfileEditor
          key={selected.id}
          profile={selected}
          others={profiles}
          machineNames={machinesUsing(selected.id)}
          catalog={catalog}
          onSaveConnector={async (connector, values, removed) => {
            await updateConnectorSecrets(connector.name, values, removed);
            await saveConnector(connector);
          }}
          onSave={async (profile) => {
            await runWithToast(() => saveProfile(profile), "Profile saved", "Couldn't save the profile");
          }}
          onDelete={() => void remove()}
        />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6">
          <EmptyState
            icon={Layers}
            title="No profile yet"
            description="A profile lists the agent CLIs and MCP connectors a machine should have. Assign it to machines, then sync them to it."
            action={{ label: "New profile", onClick: () => void create() }}
          />
        </div>
      )}
    </div>
  );
}
