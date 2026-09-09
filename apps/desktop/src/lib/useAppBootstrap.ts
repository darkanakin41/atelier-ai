import { useEffect } from "react";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useSshHosts } from "@/store/sshHosts";
import { useAgentAvailability } from "@/store/agentAvailability";
import { useRecentFiles } from "@/store/recentFiles";
import { useSessionMru } from "@/store/sessionMru";
import { useRemoteBrowsePaths } from "@/store/remoteBrowsePaths";
import { useChatMessages } from "@/store/chatMessages";
import { getHljs } from "@/lib/highlight";

// Loads all app-level state on mount. No return value — it's pure
// side-effect wiring; callers read the loaded state from the stores.
export function useAppBootstrap() {
  const load = useWorkspaces((s) => s.load);
  const loadSettings = useSettings((s) => s.load);
  const loadClaudeAccounts = useClaudeAccounts((s) => s.load);
  const loadSshHosts = useSshHosts((s) => s.load);
  const checkAgentAvailability = useAgentAvailability((s) => s.checkAvailability);
  const loadRecentFiles = useRecentFiles((s) => s.load);
  const loadSessionMru = useSessionMru((s) => s.load);
  const loadRemoteBrowsePaths = useRemoteBrowsePaths((s) => s.load);
  // Not just "chat history is restored": until this resolves the store holds
  // an empty map, and the first record() of the run persists that empty map
  // over every other session's saved history.
  const loadChatMessages = useChatMessages((s) => s.load);

  useEffect(() => {
    load();
    loadSettings();
    loadClaudeAccounts();
    loadSshHosts();
    loadRecentFiles();
    loadSessionMru();
    loadRemoteBrowsePaths();
    loadChatMessages();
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
    loadRecentFiles,
    loadSessionMru,
    loadRemoteBrowsePaths,
    loadChatMessages,
    checkAgentAvailability,
  ]);
}
