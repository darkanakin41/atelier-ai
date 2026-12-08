import { describe, it, expect, vi } from "vitest";
import {
  buildMachineEntries,
  connectionDisplay,
  filterMachines,
  machineConnection,
  machineRowBadge,
  machineRowDetail,
  plural,
  reachabilityDetail,
  removeMachineDescription,
} from "./machineList";
import type { PaneNode, Session } from "@/lib/workspaceTypes";
import type { SshHost } from "@/lib/agents";

function leaf(sessionId: string, status: Session["status"]): PaneNode {
  return { id: `${sessionId}-leaf`, type: "leaf", session: { sessionId, kind: "agent", status } } as PaneNode;
}

describe("plural", () => {
  it("adds an s except for one", () => {
    expect(plural(0, "workspace")).toBe("0 workspaces");
    expect(plural(1, "workspace")).toBe("1 workspace");
    expect(plural(2, "workspace")).toBe("2 workspaces");
  });
});

describe("buildMachineEntries", () => {
  function addressOf(host: SshHost): string {
    return buildMachineEntries([host], [], {})[1].address;
  }

  it("joins user, hostname and port into the address", () => {
    expect(addressOf({ alias: "forge", hostname: "forge.lan", user: "dev", port: 2222 })).toBe("dev@forge.lan:2222");
  });

  it("drops the address parts that are not set", () => {
    expect(addressOf({ alias: "forge", hostname: "forge.lan" })).toBe("forge.lan");
  });

  it("falls back to the alias when ~/.ssh/config holds the hostname", () => {
    expect(addressOf({ alias: "forge", user: "dev" })).toBe("dev@forge");
  });

  const workspaces = [
    { id: "w1", name: "Alpha" },
    { id: "w2", name: "Beta", remoteHost: "forge" },
    { id: "w3", name: "Gamma", remoteHost: "forge" },
  ];
  const layouts = {
    w1: { root: leaf("s1", "working") },
    w2: { root: leaf("s2", "blocked") },
    w3: { root: null },
  };

  it("lists this machine first, then each host in order", () => {
    const entries = buildMachineEntries([{ alias: "forge" }, { alias: "nas" }], workspaces, layouts);
    expect(entries.map((e) => e.key)).toEqual(["local", "forge", "nas"]);
    expect(entries[0]).toMatchObject({ host: undefined, name: "This machine", address: "Local" });
    expect(entries[1]).toMatchObject({ host: "forge", name: "forge", address: "forge" });
  });

  it("counts workspaces and live sessions per machine", () => {
    const [local, forge, nas] = buildMachineEntries([{ alias: "forge" }, { alias: "nas" }], workspaces, layouts);
    expect(local).toMatchObject({ running: 1, blocked: 0, liveSessions: 1 });
    expect(local.workspaces.map((w) => w.id)).toEqual(["w1"]);
    expect(forge).toMatchObject({ running: 0, blocked: 1, liveSessions: 1 });
    expect(forge.workspaces.map((w) => w.id)).toEqual(["w2", "w3"]);
    expect(nas).toMatchObject({ running: 0, blocked: 0, liveSessions: 0, workspaces: [] });
  });

  it("does not count exited sessions as live", () => {
    const [local] = buildMachineEntries([], [{ id: "w1", name: "Alpha" }], { w1: { root: leaf("s1", "exited") } });
    expect(local.liveSessions).toBe(0);
  });
});

describe("machineConnection", () => {
  const probe = {
    unreachable: [{ host: "nas", reason: "Connection timed out" }],
    lastSeenAt: { forge: 5_000, nas: 1_000 },
    probing: ["atlas"],
  };

  it("treats this machine as online", () => {
    expect(machineConnection(undefined, probe)).toEqual({ state: "local" });
  });

  it("reports an unreachable host with its reason and when it last answered", () => {
    expect(machineConnection("nas", probe)).toEqual({ state: "unreachable", reason: "Connection timed out", lastSeenAt: 1_000 });
  });

  it("reports a host that answered as online", () => {
    expect(machineConnection("forge", probe)).toEqual({ state: "online", lastSeenAt: 5_000 });
  });

  it("reports a host with no answer yet as checking", () => {
    expect(machineConnection("atlas", probe)).toEqual({ state: "checking", lastSeenAt: undefined });
    expect(machineConnection("new", { ...probe, probing: [] })).toEqual({ state: "checking", lastSeenAt: undefined });
  });
});

describe("connectionDisplay", () => {
  it("names each state with its dot tone", () => {
    expect(connectionDisplay({ state: "local" })).toEqual({ tone: "pulse", label: "Online" });
    expect(connectionDisplay({ state: "online", lastSeenAt: 1 })).toEqual({ tone: "pulse", label: "Online" });
    expect(connectionDisplay({ state: "checking" })).toEqual({ tone: "muted", label: "Checking…" });
    expect(connectionDisplay({ state: "unreachable", reason: "x" })).toEqual({ tone: "danger", label: "Unreachable" });
  });
});

describe("machineRowDetail", () => {
  const base = { running: 0, blocked: 0, workspaces: [] as { id: string; name: string }[] };

  it("prefers the running count, then the workspace count", () => {
    expect(machineRowDetail({ ...base, running: 2, workspaces: [{ id: "a", name: "a" }] })).toBe("2 running");
    expect(machineRowDetail({ ...base, workspaces: [{ id: "a", name: "a" }] })).toBe("1 workspace");
    expect(machineRowDetail(base)).toBeUndefined();
  });
});

describe("machineRowBadge", () => {
  it("flags an unreachable machine before one that needs you", () => {
    expect(machineRowBadge({ blocked: 2 }, { state: "unreachable", reason: "x" })).toEqual({ tone: "danger", label: "Unreachable" });
    expect(machineRowBadge({ blocked: 2 }, { state: "online", lastSeenAt: 1 })).toEqual({ tone: "warning", label: "2 need you" });
    expect(machineRowBadge({ blocked: 1 }, { state: "local" })).toEqual({ tone: "warning", label: "1 needs you" });
  });

  it("shows nothing for a calm machine", () => {
    expect(machineRowBadge({ blocked: 0 }, { state: "checking" })).toBeNull();
  });

  it("shows a running sync, then the drift from the profile once checked", () => {
    const online = { state: "online", lastSeenAt: 1 } as const;
    expect(machineRowBadge({ blocked: 0 }, online, { syncing: true, drift: 2 })).toEqual({ tone: "success", label: "Syncing" });
    expect(machineRowBadge({ blocked: 0 }, online, { syncing: false, drift: 3 })).toEqual({ tone: "info", label: "3 differ" });
    expect(machineRowBadge({ blocked: 0 }, online, { syncing: false, drift: 0 })).toEqual({ tone: "muted", label: "In sync" });
    expect(machineRowBadge({ blocked: 0 }, online, { syncing: false })).toBeNull();
    expect(machineRowBadge({ blocked: 1 }, online, { syncing: true })).toEqual({ tone: "warning", label: "1 needs you" });
  });
});

describe("reachabilityDetail", () => {
  it("explains how the state was learned", () => {
    expect(reachabilityDetail({ state: "local" })).toBe("local");
    expect(reachabilityDetail({ state: "checking" })).toBe("probing over SSH");
    expect(reachabilityDetail({ state: "unreachable", reason: "x" })).toBe("not seen this session");
  });

  it("says when the host last answered", () => {
    vi.spyOn(Date, "now").mockReturnValue(10 * 60_000);
    expect(reachabilityDetail({ state: "online", lastSeenAt: 10 * 60_000 })).toBe("answered just now");
    expect(reachabilityDetail({ state: "unreachable", reason: "x", lastSeenAt: 7 * 60_000 })).toBe("last answered 3m ago");
    vi.restoreAllMocks();
  });
});

describe("removeMachineDescription", () => {
  it("names the workspaces that lose their machine", () => {
    expect(removeMachineDescription("forge", ["api", "web"])).toBe(
      "Atelier forgets forge. 2 workspaces lose their machine: api, web. The machine itself is not changed.",
    );
    expect(removeMachineDescription("forge", ["api"])).toBe(
      "Atelier forgets forge. 1 workspace loses its machine: api. The machine itself is not changed.",
    );
  });

  it("says so when no workspace uses the machine", () => {
    expect(removeMachineDescription("nas", [])).toBe("Atelier forgets nas. No workspace uses it. The machine itself is not changed.");
  });
});

describe("filterMachines", () => {
  const entries = buildMachineEntries([{ alias: "forge", hostname: "10.0.4.21", user: "ci" }, { alias: "nas" }], [], {});

  it("keeps every machine for an empty query", () => {
    expect(filterMachines(entries, "  ")).toHaveLength(3);
  });

  it("matches the name or the address, ignoring case", () => {
    expect(filterMachines(entries, "FORGE").map((e) => e.key)).toEqual(["forge"]);
    expect(filterMachines(entries, "10.0.4").map((e) => e.key)).toEqual(["forge"]);
    expect(filterMachines(entries, "this").map((e) => e.key)).toEqual(["local"]);
  });

  it("returns nothing when no machine matches", () => {
    expect(filterMachines(entries, "xyz")).toEqual([]);
  });
});
