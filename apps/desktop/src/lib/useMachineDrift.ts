import { useEffect, useMemo } from "react";
import { hostKeyFor } from "@/lib/claudeProfiles";
import { machinePlatform } from "@/lib/agentInstall";
import { machineAgentRows, type MachineAgents } from "@/lib/machineAgents";
import { computeDrift, driftSteps, type AutoUpdaterOwners } from "@/lib/profileDrift";
import { useAssignedProfile, useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";
import { useHostProfiles } from "@/store/claudeAccounts";

const NO_OWNERS: AutoUpdaterOwners = {};

// undefined host = this machine; undefined report = agents not checked yet.
export function useMachineDrift(host: string | undefined, report: MachineAgents | undefined) {
  const hostKey = hostKeyFor(host);
  const profile = useAssignedProfile(hostKey);
  const owners = useMachineProfiles((s) => s.autoUpdater[hostKey]) ?? NO_OWNERS;
  const accounts = useHostProfiles(host);
  const setDriftCount = useMachineSync((s) => s.setDriftCount);
  const platform = machinePlatform(host);

  const items = useMemo(
    () =>
      report
        ? computeDrift({
            profile,
            agents: machineAgentRows(report),
            platform,
            accountDirs: ["", ...accounts.map((a) => a.configDir)],
            autoUpdater: owners,
          })
        : [],
    [report, profile, platform, accounts, owners],
  );
  const steps = useMemo(() => driftSteps(items, platform), [items, platform]);

  useEffect(() => {
    if (!profile) setDriftCount(hostKey, null);
    else if (report) setDriftCount(hostKey, items.length);
  }, [hostKey, profile, report, items.length, setDriftCount]);

  return { hostKey, profile, platform, items, steps };
}
