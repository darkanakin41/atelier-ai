import { create } from "zustand";

export type AgentId = "claude";

export const AGENTS: Record<AgentId, { label: string; command: string; args: string[] }> = {
  claude: {
    label: "Claude Code",
    // pwsh hosts claude so PATH / .cmd resolution work as expected on Windows
    command: "pwsh.exe",
    args: ["-NoLogo", "-NoProfile", "-Command", "claude"],
  },
};

type SessionState = {
  folder?: string;
  agent: AgentId;
  sessionKey: number;
  setFolder: (folder?: string) => void;
  setAgent: (agent: AgentId) => void;
  launch: () => void;
};

export const useSession = create<SessionState>((set) => ({
  folder: undefined,
  agent: "claude",
  sessionKey: 0,
  setFolder: (folder) => set({ folder }),
  setAgent: (agent) => set({ agent }),
  launch: () => set((s) => ({ sessionKey: s.sessionKey + 1 })),
}));
