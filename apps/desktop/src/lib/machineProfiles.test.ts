import { describe, it, expect } from "vitest";
import type { AgentId } from "@/lib/agents";
import { emptyConnector, type ConnectorDefinition } from "@/lib/connectors";
import {
  agentsNotInProfile,
  connectorsNotInProfile,
  newProfileName,
  normalizeProfiles,
  profileChanges,
  profileDraftError,
  profileSummary,
  profileUsage,
  joinNames,
  ruleLabel,
  type MachineProfile,
} from "./machineProfiles";

const WORKSTATION: MachineProfile = {
  id: "p1",
  name: "Workstation",
  description: "Daily driver",
  agents: [
    { agentId: "claude", rule: { kind: "latest" } },
    { agentId: "opencode", rule: { kind: "pinned", version: "0.15.2" } },
  ],
  connectors: [{ name: "playwright" }],
};

const PLAYWRIGHT: ConnectorDefinition = { ...emptyConnector(), name: "playwright", command: "npx" };
const GITHUB: ConnectorDefinition = { ...PLAYWRIGHT, name: "github" };
const CATALOG = [PLAYWRIGHT, GITHUB];

describe("normalizeProfiles", () => {
  it("keeps valid profiles as they are", () => {
    expect(normalizeProfiles([WORKSTATION])).toEqual([WORKSTATION]);
  });

  it("fills sections a saved profile predates", () => {
    expect(normalizeProfiles([{ id: "p2", name: "Bare" }])).toEqual([
      { id: "p2", name: "Bare", description: "", agents: [], connectors: [] },
    ]);
  });

  it("drops entries that are not profiles, unknown agents and rules an agent does not support", () => {
    expect(
      normalizeProfiles([
        null,
        "x",
        { name: "no id" },
        {
          id: "p3",
          name: "Mixed",
          agents: [
            { agentId: "gone", rule: { kind: "latest" } },
            { agentId: "claude", rule: { kind: "pinned" } },
            { agentId: "opencode", rule: { kind: "stable" } },
            { agentId: "pi", rule: { kind: "latest" } },
          ],
          connectors: [{ name: "github" }, { id: "no name" }, "sentry"],
        },
      ]),
    ).toEqual([
      {
        id: "p3",
        name: "Mixed",
        description: "",
        agents: [{ agentId: "pi", rule: { kind: "latest" } }],
        connectors: [{ name: "github" }],
      },
    ]);
  });

  it("reads anything but an array as no profiles", () => {
    expect(normalizeProfiles(undefined)).toEqual([]);
    expect(normalizeProfiles({})).toEqual([]);
  });
});

describe("ruleLabel", () => {
  it("names each rule and shows a pinned version", () => {
    expect(ruleLabel({ kind: "latest" })).toBe("Latest");
    expect(ruleLabel({ kind: "stable" })).toBe("Stable");
    expect(ruleLabel({ kind: "pinned", version: "2.1.40" })).toBe("Pinned · 2.1.40");
  });
});

describe("profileSummary", () => {
  it("counts the agents and connectors", () => {
    expect(profileSummary(WORKSTATION)).toBe("2 agents · 1 connector");
    expect(profileSummary({ ...WORKSTATION, connectors: [{ name: "a" }, { name: "b" }] })).toBe("2 agents · 2 connectors");
    expect(profileSummary({ ...WORKSTATION, agents: [], connectors: [] })).toBe("No agents");
  });
});

describe("profileDraftError", () => {
  it("accepts a named profile with valid pins", () => {
    expect(profileDraftError(WORKSTATION, [], CATALOG)).toBeNull();
  });

  it("needs a unique name", () => {
    expect(profileDraftError({ ...WORKSTATION, name: "  " }, [], CATALOG)).toBe("Give the profile a name");
    expect(profileDraftError(WORKSTATION, [{ ...WORKSTATION, id: "other", name: "workstation " }], CATALOG)).toBe(
      "Another profile is already called Workstation",
    );
  });

  it("needs a plain version for each pin", () => {
    const draft: MachineProfile = { ...WORKSTATION, agents: [{ agentId: "claude", rule: { kind: "pinned", version: "latest" } }] };
    expect(profileDraftError(draft, [], CATALOG)).toBe("Pin Claude Code to a version such as 2.1.40");
    const ghost = { ...draft, agents: [{ agentId: "ghost" as AgentId, rule: { kind: "pinned" as const, version: "x" } }] };
    expect(profileDraftError(ghost, [], CATALOG)).toBe("Pin ghost to a version such as 2.1.40");
  });

  it("needs each connector in the catalog", () => {
    expect(profileDraftError({ ...WORKSTATION, connectors: [{ name: "gone" }] }, [], CATALOG)).toBe(
      "gone is no longer in the connector catalog; remove it",
    );
  });
});

describe("agentsNotInProfile", () => {
  it("lists the agents a profile can still add, in catalog order", () => {
    expect(agentsNotInProfile(WORKSTATION)).toEqual(["codex", "pi"]);
  });
});

describe("connectorsNotInProfile", () => {
  it("lists the catalog entries a profile can still add", () => {
    expect(connectorsNotInProfile(WORKSTATION, CATALOG)).toEqual([GITHUB]);
  });
});

describe("profileChanges", () => {
  it("counts the fields and agents that differ from the saved profile", () => {
    expect(profileChanges(WORKSTATION, WORKSTATION)).toEqual({ count: 0, agents: [], connectors: [] });
    const draft: MachineProfile = {
      ...WORKSTATION,
      name: "Laptop",
      agents: [
        { agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } },
        { agentId: "codex", rule: { kind: "latest" } },
      ],
    };
    expect(profileChanges(WORKSTATION, draft)).toEqual({ count: 4, agents: ["claude", "codex"], connectors: [] });
  });

  it("counts connectors added and removed, and marks the added ones", () => {
    expect(profileChanges(WORKSTATION, { ...WORKSTATION, connectors: [{ name: "github" }] })).toEqual({
      count: 2,
      agents: [],
      connectors: ["github"],
    });
  });
});

describe("joinNames", () => {
  it("joins one, two or more names in a sentence", () => {
    expect(joinNames(["forge"])).toBe("forge");
    expect(joinNames(["This machine", "forge"])).toBe("This machine and forge");
    expect(joinNames(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("profileUsage", () => {
  it("names the machines that use the profile", () => {
    expect(profileUsage([])).toBe("Not used by any machine");
    expect(profileUsage(["forge"])).toBe("Used by forge");
    expect(profileUsage(["This machine", "forge", "atlas"])).toBe("Used by This machine, forge and atlas");
  });
});

describe("newProfileName", () => {
  it("picks the first free name", () => {
    expect(newProfileName([])).toBe("New profile");
    expect(newProfileName([{ ...WORKSTATION, name: "New profile" }, { ...WORKSTATION, name: "New profile 2" }])).toBe(
      "New profile 3",
    );
  });
});
