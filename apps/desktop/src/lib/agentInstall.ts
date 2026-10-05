import type { AgentId } from "@/lib/agents";

export const AGENT_INSTALL: Record<AgentId, { command: string; docsUrl: string }> = {
  claude: {
    command: "npm install -g @anthropic-ai/claude-code",
    docsUrl: "https://docs.claude.com/en/docs/claude-code",
  },
  opencode: {
    command: "npm install -g opencode-ai",
    docsUrl: "https://opencode.ai/docs",
  },
  codex: {
    command: "npm install -g @openai/codex",
    docsUrl: "https://github.com/openai/codex",
  },
  pi: {
    command: "npm install -g @earendil-works/pi-coding-agent",
    docsUrl: "https://github.com/badlogic/pi-mono",
  },
};
