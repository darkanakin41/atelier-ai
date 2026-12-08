import { useEffect, useMemo } from "react";
import { hostKeyFor } from "@/lib/claudeProfiles";
import { machinePlatform } from "@/lib/agentInstall";
import type { AccountConnectors } from "@/lib/connectors";
import type { QueryStatus } from "@/lib/machineDriftStatus";
import type { MachineHost } from "@/lib/machineList";
import { machineAgentRows, type MachineAgents } from "@/lib/machineAgents";
import { computeDrift, driftSteps, type AutoUpdaterOwners } from "@/lib/profileDrift";
import { useAssignedProfile, useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";
import { useAccountDirs } from "@/store/claudeAccounts";

const NO_OWNERS: AutoUpdaterOwners = {};

export function useMachineDrift(
  host: MachineHost,
  report: MachineAgents | undefined,
  connectors?: AccountConnectors[],
  connectorsStatus?: QueryStatus,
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

  // While either read is in flight the list keeps the last settled count,
  // so a reload doesn't flash a partial one. A failed connectors read counts
  // like an account whose config can't be read: drift from the agents alone.
  const settled = report !== undefined && (connectors !== undefined || connectorsStatus === "error");
  useEffect(() => {
    if (!profile) setDriftCount(hostKey, null);
    else if (settled) setDriftCount(hostKey, items.length);
  }, [hostKey, profile, settled, items.length, setDriftCount]);

  return { hostKey, profile, platform, accountDirs, items, steps };
}
