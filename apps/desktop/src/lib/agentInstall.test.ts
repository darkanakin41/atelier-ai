import { describe, it, expect } from "vitest";
import { AGENTS, type AgentId } from "@/lib/agents";
import { AGENT_INSTALL } from "./agentInstall";

describe("AGENT_INSTALL", () => {
  it.each(Object.keys(AGENTS) as AgentId[])("gives %s an install command naming its package and an https docs link", (id) => {
    expect(AGENT_INSTALL[id].command).toMatch(/^npm install -g \S+$/);
    expect(AGENT_INSTALL[id].docsUrl).toMatch(/^https:\/\//);
  });
});
