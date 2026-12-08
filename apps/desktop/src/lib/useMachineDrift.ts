import { useEffect, useMemo } from "react";
import { hostKeyFor } from "@/lib/claudeProfiles";
import { machinePlatform } from "@/lib/agentInstall";
import type { AccountConnectors } from "@/lib/connectors";
import { machineAgentRows, type MachineAgents } from "@/lib/machineAgents";
import { computeDrift, driftSteps, type AutoUpdaterOwners } from "@/lib/profileDrift";
import { useAssignedProfile, useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";
import { useAccountDirs } from "@/store/claudeAccounts";

const NO_OWNERS: AutoUpdaterOwners = {};

// undefined host = this machine; undefined report = agents not checked yet;
// undefined connectors = not read yet.
export function useMachineDrift(
  host: string | undefined,
  report: MachineAgents | undefined,
  connectors?: AccountConnectors[],
) {
  const hostKey = hostKeyFor(host);
  const profile = useAssignedProfile(hostKey);
  const owners = useMachineProfiles((s) => s.autoUpdater[hostKey]) ?? NO_OWNERS;
  const catalog = useMachineProfiles((s) => s.connectors);
  const accountDirs = useAccountDirs(host);
  const setDriftCount = useMachineSync((s) => s.setDriftCount);
  const platform = machinePlatform(host);

  const items = useMemo(
    () =>
      report
        ? computeDrift({
            profile,
            agents: machineAgentRows(report),
            platform,
            accountDirs,
            autoUpdater: owners,
            catalog,
            connectors,
          })
        : [],
    [report, profile, platform, accountDirs, owners, catalog, connectors],
  );
  const steps = useMemo(() => driftSteps(items, platform), [items, platform]);

  useEffect(() => {
    if (!profile) setDriftCount(hostKey, null);
    else if (report) setDriftCount(hostKey, items.length);
  }, [hostKey, profile, report, items.length, setDriftCount]);

  return { hostKey, profile, platform, accountDirs, items, steps };
}
