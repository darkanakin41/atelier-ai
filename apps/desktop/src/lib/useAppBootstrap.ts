import { useEffect } from "react";
import { toast } from "sonner";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useSshHosts } from "@/store/sshHosts";
import { useBackend, DEFAULT_URL } from "@/store/backend";
import { useMachine } from "@/store/machine";
import { useMachines } from "@/store/machines";
import { useAgentAvailability } from "@/store/agentAvailability";
import { useRecentFiles } from "@/store/recentFiles";
import { useSessionMru } from "@/store/sessionMru";
import { machineControlClient } from "@/lib/MachineControlClient";
import { getHljs } from "@/lib/highlight";

// Loads all app-level state on mount and keeps the machine-control
// connection in sync with pairing/backend config. No return value — it's
// pure side-effect wiring; callers read the loaded state from the stores.
export function useAppBootstrap() {
  const load = useWorkspaces((s) => s.load);
  const probe = useWorkspaces((s) => s.probe);
  const loadSettings = useSettings((s) => s.load);
  const loadClaudeAccounts = useClaudeAccounts((s) => s.load);
  const loadSshHosts = useSshHosts((s) => s.load);
  const loadBackend = useBackend((s) => s.load);
  const backendUrl = useBackend((s) => s.url);
  // The backend is "configured" (and thus a real failure when down) only once the
  // user points it away from the default local URL — otherwise it's unused in 1.x.
  const backendConfigured = backendUrl !== DEFAULT_URL;
  const loadMachine = useMachine((s) => s.load);
  const machineId = useMachine((s) => s.machineId);
  const loadMachines = useMachines((s) => s.load);
  const checkAgentAvailability = useAgentAvailability((s) => s.checkAvailability);
  const loadRecentFiles = useRecentFiles((s) => s.load);
  const loadSessionMru = useSessionMru((s) => s.load);

  useEffect(() => {
    // Load backend config first so workspaces.load() uses the correct URL
    loadBackend().then(() => load());
    loadSettings();
    loadClaudeAccounts();
    loadSshHosts();
    loadMachine();
    loadMachines();
    loadRecentFiles();
    loadSessionMru();
    checkAgentAvailability();
    // Warm up highlight.js in the background so first file open is instant
    const t = setTimeout(() => { getHljs().catch(() => {}); }, 1500);
    // Probe backend every 30 s to detect reconnect and sync pending mutations
    const probeInterval = setInterval(() => { probe().catch(() => {}); }, 30_000);
    return () => {
      clearTimeout(t);
      clearInterval(probeInterval);
    };
  }, [
    load,
    loadSettings,
    loadClaudeAccounts,
    loadSshHosts,
    loadBackend,
    loadMachine,
    loadMachines,
    loadRecentFiles,
    loadSessionMru,
    probe,
    checkAgentAvailability,
  ]);

  // Connect once paired against a configured backend; MachineControlClient
  // handles its own reconnect-with-backoff on an unexpected drop, so this
  // effect only needs to react to the small set of things that should
  // actually open/close the connection outright.
  useEffect(() => {
    if (!machineId || !backendConfigured) return;
    machineControlClient.onLaunch = (workspace) => {
      toast.info("Hosting a remote session", {
        description: `${workspace.name} was launched here on another machine's behalf.`,
      });
    };
    // The backend closes the control socket with code 1008 when it no longer
    // recognizes this machine id (e.g. its DB was reset) — drop the stale
    // local pairing so the pairing dialog reappears, mirroring the old
    // REST-heartbeat 404 handling this replaces.
    machineControlClient.onNotFound = () => {
      useMachine.getState().clearPairing().catch(() => {});
    };
    machineControlClient.connect(machineId);
    return () => {
      machineControlClient.onLaunch = undefined;
      machineControlClient.onNotFound = undefined;
      machineControlClient.close();
    };
  }, [machineId, backendConfigured]);
}
