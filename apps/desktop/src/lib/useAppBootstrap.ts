import { useEffect } from "react";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useSshHosts } from "@/store/sshHosts";
import { useMachineProfiles } from "@/store/machineProfiles";
import { useAgentAvailability } from "@/store/agentAvailability";
import { useRecentFiles } from "@/store/recentFiles";
import { useDiffReviews } from "@/store/diffReviews";
import { useProjectChecks } from "@/store/projectChecks";
import { useSessionMru } from "@/store/sessionMru";
import { useRemoteBrowsePaths } from "@/store/remoteBrowsePaths";
import { useSnippets } from "@/store/snippets";
import { getHljs } from "@/lib/highlight";

// Loads all app-level state on mount. No return value — it's pure
// side-effect wiring; callers read the loaded state from the stores.
export function useAppBootstrap() {
  const load = useWorkspaces((s) => s.load);
  const loadSettings = useSettings((s) => s.load);
  const loadClaudeAccounts = useClaudeAccounts((s) => s.load);
  const loadSshHosts = useSshHosts((s) => s.load);
  const loadMachineProfiles = useMachineProfiles((s) => s.load);
  const checkAgentAvailability = useAgentAvailability((s) => s.checkAvailability);
  const loadRecentFiles = useRecentFiles((s) => s.load);
  const loadDiffReviews = useDiffReviews((s) => s.load);
  const loadProjectChecks = useProjectChecks((s) => s.load);
  const loadSessionMru = useSessionMru((s) => s.load);
  const loadRemoteBrowsePaths = useRemoteBrowsePaths((s) => s.load);
  const loadSnippets = useSnippets((s) => s.load);

  useEffect(() => {
    load();
    loadSettings();
    loadClaudeAccounts();
    loadSshHosts();
    loadMachineProfiles();
    loadRecentFiles();
    loadDiffReviews();
    loadProjectChecks();
    loadSessionMru();
    loadRemoteBrowsePaths();
    loadSnippets();
    checkAgentAvailability();
    // Warm up highlight.js in the background so first file open is instant
    const t = setTimeout(() => { getHljs().catch(() => {}); }, 1500);
    return () => {
      clearTimeout(t);
    };
  }, [
    load,
    loadSettings,
    loadClaudeAccounts,
    loadSshHosts,
    loadMachineProfiles,
    loadRecentFiles,
    loadDiffReviews,
    loadProjectChecks,
    loadSessionMru,
    loadRemoteBrowsePaths,
    loadSnippets,
    checkAgentAvailability,
  ]);
}
