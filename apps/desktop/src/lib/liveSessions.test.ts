import { describe, it, expect } from "vitest";
import {
  IDLE_FOLD_THRESHOLD,
  LOCAL_MACHINE,
  accountTargetsOf,
  accountWindowKey,
  collectLiveSessionTargets,
  countByMachine,
  describeLiveSession,
  filterByMachine,
  foldIdleSessions,
  hasLiveAgentSession,
  liveSessionSignatures,
  liveSessionsHeadline,
  liveStatusLine,
  machineLabel,
  sortLiveSessions,
  statsTargetsOf,
} from "./liveSessions";
import { makeLiveSession } from "@/test/liveSessionFixtures";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";
import type { SessionStats } from "@/lib/sessionStats";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws1",
    type: "workbench",
    name: "home-v3",
    folder: "/src/atelier",
    agentId: "claude",
    projectId: "p1",
    createdAt: 1000,
    sessionCount: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

function leaf(session: Session) {
  return { id: session.sessionId, type: "leaf" as const, session };
}

function split(...sessions: Session[]) {
  return { id: "split", type: "split" as const, direction: "horizontal" as const, children: sessions.map(leaf), sizes: sessions.map(() => 1 / sessions.length) };
}

const NOW = Date.parse("2026-12-08T10:00:00Z");

function stats(overrides: Partial<SessionStats> = {}): SessionStats {
  return {
    startedAt: "2026-12-08T09:00:00Z",
    lastPromptAt: "2026-12-08T09:58:00Z",
    lastTurnDurationMs: 30_000,
    lastTurnEndedAt: "2026-12-08T09:50:00Z",
    latestModel: "claude-sonnet-4-6",
    latestContextTokens: 50_000,
    days: [],
    ...overrides,
  };
}

type LiveSessionContext = Parameters<typeof describeLiveSession>[1];

function context(overrides: Partial<LiveSessionContext> = {}): LiveSessionContext {
  return {
    projectNameById: new Map([["p1", "atelier-ai"]]),
    profilesByHost: {},
    statsById: {},
    windowPctByAccount: {},
    now: NOW,
    ...overrides,
  };
}

describe("machineLabel", () => {
  it("names the local machine and keeps an SSH alias", () => {
    expect(machineLabel(undefined)).toBe(LOCAL_MACHINE);
    expect(machineLabel("forge")).toBe("forge");
  });
});

describe("accountWindowKey", () => {
  it("keys a login by host and config dir", () => {
    expect(accountWindowKey(undefined, undefined)).toBe("local|");
    expect(accountWindowKey("forge", "/home/me/.claude-work")).toBe("forge|/home/me/.claude-work");
  });
});

describe("collectLiveSessionTargets", () => {
  it("keeps only agent sessions that have not exited, with their pane index", () => {
    const ws = makeWorkspace();
    const agent = makeSession({ sessionId: "a" });
    const exited = makeSession({ sessionId: "b", status: "exited" });
    const shell = makeSession({ sessionId: "c", kind: "terminal" });
    const idle = makeSession({ sessionId: "d", status: "idle" });
    const layouts: Record<string, WorkspaceLayout> = { ws1: { root: split(agent, exited, shell, idle), activeSessionId: "a" } };

    const targets = collectLiveSessionTargets([ws], layouts);

    expect(targets.map((t) => [t.session.sessionId, t.index])).toEqual([["a", 0], ["d", 3]]);
  });

  it("returns nothing for a workspace without a layout", () => {
    expect(collectLiveSessionTargets([makeWorkspace()], {})).toEqual([]);
  });
});

describe("hasLiveAgentSession", () => {
  it("is true only when a live agent pane exists", () => {
    const layouts: Record<string, WorkspaceLayout> = {
      live: { root: leaf(makeSession()), activeSessionId: "s1" },
      exited: { root: leaf(makeSession({ status: "exited" })), activeSessionId: "s1" },
      shell: { root: leaf(makeSession({ kind: "terminal" })), activeSessionId: "s1" },
    };
    expect(hasLiveAgentSession("live", layouts)).toBe(true);
    expect(hasLiveAgentSession("exited", layouts)).toBe(false);
    expect(hasLiveAgentSession("shell", layouts)).toBe(false);
    expect(hasLiveAgentSession("missing", layouts)).toBe(false);
  });
});

describe("liveSessionSignatures", () => {
  const base = makeSession({ name: "fix", attention: { id: "prompt-1", complete: true, options: [], summary: "x", capturedAt: 1 } });
  const sig = (session: Session) => liveSessionSignatures({ ws1: { root: leaf(session), activeSessionId: "s1" } }).ws1;

  it("changes when a field that Home or the palette reads changes", () => {
    const before = sig(base);
    expect(sig({ ...base, status: "blocked" })).not.toBe(before);
    expect(sig({ ...base, name: "other" })).not.toBe(before);
    expect(sig({ ...base, attention: { id: "prompt-1", complete: true, options: [], summary: "x", capturedAt: 2 } })).not.toBe(before);
    expect(sig({ ...base, attention: { id: "prompt-1", complete: false, options: [], summary: "x", capturedAt: 1 } })).not.toBe(before);
    expect(sig({ ...base, attention: { id: "prompt-2", complete: true, options: [], summary: "y", capturedAt: 1 } })).not.toBe(before);
    expect(sig({ ...base, exitCode: 0 })).not.toBe(before);
    expect(sig({ ...base, agentId: "codex" })).not.toBe(before);
    expect(sig({ ...base, backgroundActivity: ["shell"] })).not.toBe(before);
    expect(sig({ ...base, scheduled: true })).not.toBe(before);
    expect(sig({ ...base, launchOptions: { accountId: "work" } })).not.toBe(before);
    expect(sig({ ...base, claudeSessionId: "uuid" })).not.toBe(before);
  });

  it("ignores fields it does not read", () => {
    expect(sig({ ...base, liveCwd: "/tmp", shellReady: true, unread: true })).toBe(sig(base));
  });

  it("is empty for an empty layout", () => {
    expect(liveSessionSignatures({ ws1: { root: null, activeSessionId: "" } })).toEqual({ ws1: "" });
  });
});

describe("statsTargetsOf", () => {
  it("lists Claude sessions with their host, account config dir and working flag", () => {
    const local = { workspace: makeWorkspace(), session: makeSession({ claudeSessionId: "c1", launchOptions: { accountId: "work" } }) as never, index: 0 };
    const remote = { workspace: makeWorkspace({ id: "ws2", remoteHost: "forge" }), session: makeSession({ status: "idle", claudeSessionId: "c2" }) as never, index: 0 };
    const opencode = { workspace: makeWorkspace({ id: "ws3", agentId: "opencode" }), session: makeSession({ claudeSessionId: "c3" }) as never, index: 0 };
    const noId = { workspace: makeWorkspace({ id: "ws4" }), session: makeSession() as never, index: 0 };
    const profiles = { local: [{ id: "work", label: "work", configDir: "/cfg/work" }] };

    expect(statsTargetsOf([local, remote, opencode, noId], profiles)).toEqual([
      { statsId: "c1", host: undefined, configDir: "/cfg/work", working: true },
      { statsId: "c2", host: "forge", configDir: undefined, working: false },
    ]);
  });
});

describe("accountTargetsOf", () => {
  it("returns each Claude login once and skips other agents", () => {
    const profiles = { local: [{ id: "work", label: "work", configDir: "/cfg/work" }] };
    const t = (id: string, overrides: Partial<Workspace>, session: Partial<Session> = {}) => ({
      workspace: makeWorkspace({ id, ...overrides }),
      session: makeSession(session) as never,
      index: 0,
    });

    const accounts = accountTargetsOf(
      [
        t("a", {}),
        t("b", {}),
        t("c", {}, { launchOptions: { accountId: "work" } }),
        t("d", { remoteHost: "forge" }),
        t("e", { agentId: "opencode" }),
      ],
      profiles,
    );

    expect(accounts).toEqual([
      { key: "local|", host: undefined, configDir: undefined },
      { key: "local|/cfg/work", host: undefined, configDir: "/cfg/work" },
      { key: "forge|", host: "forge", configDir: undefined },
    ]);
  });
});

describe("describeLiveSession", () => {
  it("describes a working Claude session from its stats and 5-hour window", () => {
    const workspace = makeWorkspace({ remoteHost: "forge" });
    const session = makeSession({
      name: "dashboard-rework",
      claudeSessionId: "c1",
      launchOptions: { accountId: "work" },
      backgroundActivity: ["shell"],
      scheduled: true,
    });
    const row = describeLiveSession(
      { workspace, session: session as never, index: 0 },
      context({
        profilesByHost: { forge: [{ id: "work", label: "work", configDir: "/cfg/work" }] },
        statsById: { c1: stats() },
        windowPctByAccount: { "forge|/cfg/work": 41 },
      }),
    );

    expect(row).toMatchObject({
      key: "ws1:s1",
      status: "working",
      sessionName: "dashboard-rework",
      workspaceName: "home-v3",
      projectName: "atelier-ai",
      machine: "forge",
      agentLabel: "Claude Code",
      accountLabel: "work",
      waitingMs: null,
      turnMs: 120_000,
      lastTurnMs: 30_000,
      runMs: 3_600_000,
      background: ["shell"],
      scheduled: true,
    });
    expect(row.usage).toEqual({ kind: "known", cost: "$0.00", tokens: "0", contextPct: 25, windowPct: 41 });
  });

  it("reports a blocked session's request and wait", () => {
    const attention = { id: "prompt-1", complete: true, tool: "Bash", command: "pnpm test", options: [], summary: "Allow Bash", capturedAt: NOW - 90_000 };
    const row = describeLiveSession(
      { workspace: makeWorkspace(), session: makeSession({ status: "blocked", attention }) as never, index: 1 },
      context(),
    );
    expect(row.attention).toBe(attention);
    expect(row.waitingMs).toBe(90_000);
    expect(row.sessionName).toBe("#02");
  });

  it("has no wait for a blocked session whose request was not read yet", () => {
    const row = describeLiveSession(
      { workspace: makeWorkspace(), session: makeSession({ status: "blocked" }) as never, index: 0 },
      context(),
    );
    expect(row.waitingMs).toBeNull();
  });

  it("marks usage pending until the transcript is read, with no window or context", () => {
    const pending = describeLiveSession(
      { workspace: makeWorkspace(), session: makeSession({ claudeSessionId: "c1" }) as never, index: 0 },
      context(),
    );
    expect(pending.usage).toEqual({ kind: "pending" });
    expect(pending.runMs).toBeNull();

    const known = describeLiveSession(
      { workspace: makeWorkspace(), session: makeSession({ status: "idle", claudeSessionId: "c1" }) as never, index: 0 },
      context({ statsById: { c1: stats({ latestContextTokens: null }) } }),
    );
    expect(known.usage).toMatchObject({ kind: "known", contextPct: null, windowPct: null });
    expect(known.turnMs).toBeNull();
  });

  it("has no usage for an agent without Claude transcripts, and falls back on unknown names", () => {
    const row = describeLiveSession(
      { workspace: makeWorkspace({ agentId: "opencode", projectId: "gone" }), session: makeSession({ claudeSessionId: "c1" }) as never, index: 0 },
      context(),
    );
    expect(row.usage).toEqual({ kind: "unsupported", agentLabel: "OpenCode" });
    expect(row.projectName).toBe("Unknown project");
    expect(row.accountLabel).toBe("default");
    expect(row.machine).toBe(LOCAL_MACHINE);
  });

  it("shows the raw id of an agent this build does not know", () => {
    const row = describeLiveSession(
      { workspace: makeWorkspace({ agentId: "retired" as never }), session: makeSession() as never, index: 0 },
      context(),
    );
    expect(row.agentLabel).toBe("retired");
    expect(row.usage).toEqual({ kind: "unsupported", agentLabel: "retired" });
  });
});

describe("sortLiveSessions", () => {
  it("puts Needs you first by longest wait, then Working, Done, Idle in their own order", () => {
    const rows = [
      makeLiveSession({ key: "idle", status: "idle" }),
      makeLiveSession({ key: "done", status: "done" }),
      makeLiveSession({ key: "w1", status: "working" }),
      makeLiveSession({ key: "b-short", status: "blocked", waitingMs: 10 }),
      makeLiveSession({ key: "w2", status: "working" }),
      makeLiveSession({ key: "b-long", status: "blocked", waitingMs: 500 }),
      makeLiveSession({ key: "b-none", status: "blocked", waitingMs: null }),
      makeLiveSession({ key: "b-none2", status: "blocked", waitingMs: null }),
    ];
    expect(sortLiveSessions(rows).map((r) => r.key)).toEqual(["b-long", "b-short", "b-none", "b-none2", "w1", "w2", "done", "idle"]);
  });
});

describe("countByMachine and filterByMachine", () => {
  const rows = [
    makeLiveSession({ key: "1", machine: "studio-mac" }),
    makeLiveSession({ key: "2", machine: "forge" }),
    makeLiveSession({ key: "3", machine: LOCAL_MACHINE }),
    makeLiveSession({ key: "4", machine: "forge" }),
  ];

  it("counts sessions per machine, this machine first then by name", () => {
    expect(countByMachine(rows)).toEqual([
      { machine: LOCAL_MACHINE, count: 1 },
      { machine: "forge", count: 2 },
      { machine: "studio-mac", count: 1 },
    ]);
  });

  it("sorts hosts by name when this machine has no session", () => {
    expect(countByMachine(rows.filter((r) => r.machine !== LOCAL_MACHINE)).map((m) => m.machine)).toEqual(["forge", "studio-mac"]);
  });

  it("filters to one machine, or keeps all for null", () => {
    expect(filterByMachine(rows, "forge").map((r) => r.key)).toEqual(["2", "4"]);
    expect(filterByMachine(rows, null)).toBe(rows);
  });
});

describe("foldIdleSessions", () => {
  const many = Array.from({ length: IDLE_FOLD_THRESHOLD + 1 }, (_, i) =>
    makeLiveSession({ key: String(i), status: i < 3 ? "working" : "idle" }),
  );

  it("keeps every row up to the threshold", () => {
    const few = many.slice(0, IDLE_FOLD_THRESHOLD);
    expect(foldIdleSessions(few, false)).toEqual({ visible: few, foldedIdle: 0 });
  });

  it("folds idle rows above the threshold", () => {
    const { visible, foldedIdle } = foldIdleSessions(many, false);
    expect(visible.map((r) => r.key)).toEqual(["0", "1", "2"]);
    expect(foldedIdle).toBe(IDLE_FOLD_THRESHOLD - 2);
  });

  it("shows everything once expanded", () => {
    expect(foldIdleSessions(many, true)).toEqual({ visible: many, foldedIdle: 0 });
  });
});

describe("liveSessionsHeadline", () => {
  it("counts sessions and machines, and says when all are idle", () => {
    expect(liveSessionsHeadline([])).toBe("0 sessions");
    expect(liveSessionsHeadline([makeLiveSession({ status: "working" })])).toBe("1 session on 1 machine");
    expect(
      liveSessionsHeadline([
        makeLiveSession({ status: "working", machine: "forge" }),
        makeLiveSession({ status: "idle", machine: LOCAL_MACHINE }),
      ]),
    ).toBe("2 sessions on 2 machines");
    expect(liveSessionsHeadline([makeLiveSession({ status: "idle" }), makeLiveSession({ status: "idle" })])).toBe(
      "2 sessions · all idle",
    );
  });
});

describe("liveStatusLine", () => {
  it("counts each status present, the ones that need you first", () => {
    expect(liveStatusLine([])).toBe("Nothing running");
    expect(
      liveStatusLine([
        makeLiveSession({ status: "idle" }),
        makeLiveSession({ status: "working" }),
        makeLiveSession({ status: "blocked" }),
        makeLiveSession({ status: "working" }),
        makeLiveSession({ status: "blocked" }),
      ]),
    ).toBe("2 need you, 2 working, 1 idle");
  });

  it("counts the agents to review after those that work", () => {
    expect(liveStatusLine([makeLiveSession({ status: "idle" }), makeLiveSession({ status: "working" })], 3)).toBe(
      "1 working, 3 to review, 1 idle",
    );
    expect(liveStatusLine([], 1)).toBe("1 to review");
  });
});
