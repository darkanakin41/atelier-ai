import { ExternalLink, RefreshCw } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/atoms/Chip";
import { DriftRow } from "@/components/molecules/DriftRow";
import { SectionCard } from "@/components/molecules/SectionCard";
import { SyncStatusChip, type SyncStatus } from "@/components/molecules/SyncStatusChip";
import { agentDocsUrl } from "@/lib/agentInstall";
import { plural } from "@/lib/machineList";
import { driftRowText, isFixable, type DriftItem } from "@/lib/profileDrift";

type Props = {
  machineName: string;
  // undefined = the machine has no profile.
  profileName?: string;
  status: "loading" | "ready" | "error";
  items: DriftItem[];
  syncBusy: boolean;
  onSyncItem: (item: DriftItem) => void;
  onAddToProfile: (item: Extract<DriftItem, { kind: "extra" }>) => void;
  onRecheck: () => void;
};

function itemStatus(item: DriftItem): SyncStatus {
  if (item.kind === "extra") return "extra";
  if (item.kind === "auto-updater") return "setting";
  if (item.manual) return "manual";
  return item.kind === "missing" ? "missing" : "update";
}

export function MachineDriftCard({
  machineName,
  profileName,
  status,
  items,
  syncBusy,
  onSyncItem,
  onAddToProfile,
  onRecheck,
}: Props) {
  if (!profileName) {
    return (
      <SectionCard title="Profile">
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {machineName} has no profile. Pick one in the header to see how it differs, or create one in Profiles.
        </p>
      </SectionCard>
    );
  }

  const fixable = items.filter(isFixable).length;
  return (
    <SectionCard
      title={
        <span className="inline-flex items-center gap-2">
          Differences from {profileName}
          {items.length > 0 && (
            <Chip tone="info" variant="outline" className="rounded-sm px-1.5 font-mono">
              {items.length}
            </Chip>
          )}
        </span>
      }
      actions={
        <Button size="sm" variant="ghost" className="gap-1.5" onClick={onRecheck} disabled={status === "loading"}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          {status === "loading" ? "Checking…" : "Check again"}
        </Button>
      }
    >
      {status === "loading" && <p className="px-4 py-3 text-sm text-muted-foreground">Checking the agents on {machineName}…</p>}
      {status === "error" && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          Couldn't check {machineName}, so its differences are unknown. Check again once it answers.
        </p>
      )}
      {status === "ready" && items.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {machineName} matches {profileName}.
        </p>
      )}
      {status === "ready" && items.length > 0 && (
        <>
          <ul>
            {items.map((item) => {
              const text = driftRowText(item);
              const key = item.kind === "auto-updater" ? item.kind : `${item.kind}:${item.agentId}`;
              return (
                <DriftRow
                  key={key}
                  section={text.section}
                  title={text.title}
                  detail={text.detail}
                  trailing={
                    <>
                      <SyncStatusChip status={itemStatus(item)} label={text.status} />
                      {item.kind === "extra" ? (
                        <Button size="sm" variant="outline" onClick={() => onAddToProfile(item)}>
                          Add to profile
                        </Button>
                      ) : isFixable(item) ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={syncBusy}
                          onClick={() => onSyncItem(item)}
                          aria-label={`Sync ${text.title}`}
                        >
                          Sync
                        </Button>
                      ) : (
                        item.kind !== "auto-updater" && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="gap-1.5"
                            onClick={() => void openUrl(agentDocsUrl(item.agentId))}
                          >
                            <ExternalLink className="size-3.5" aria-hidden="true" />
                            Install guide
                          </Button>
                        )
                      )}
                    </>
                  }
                />
              );
            })}
          </ul>
          <p className="border-t border-border px-4 py-3 text-xs text-subtle-foreground">
            {fixable > 0
              ? `Sync installs or updates the ${plural(fixable, "item")} Atelier can fix. It never removes anything.`
              : "Atelier can't fix these here. Install by hand, or add the extra agents to the profile."}
          </p>
        </>
      )}
    </SectionCard>
  );
}
