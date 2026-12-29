import { describe, it, expect } from "vitest";
import type { WorkspaceLayout, SplitNode, LeafNode } from "@/lib/workspaceTypes";
import { toBlueprint, rehydrate, migrateBlueprint, assignPaneAgents, type RestorableLayout } from "@/lib/sessionRestore";
import { makeLeaf, collectLeaves } from "@/lib/paneTree";

function leaf(id: string, kind: "agent" | "terminal" = "agent", name?: string): LeafNode {
  return { id: `n-${id}`, type: "leaf", session: { sessionId: id, kind, status: "working", name } };
}

describe("sessionRestore tree blueprints", () => {
  it("round-trips a nested layout (shape, kinds, names, sizes, active)", () => {
    const inner: SplitNode = {
      id: "s-inner", type: "split", direction: "vertical",
      children: [leaf("b", "terminal", "logs"), leaf("c")], sizes: [0.3, 0.7],
    };
    const root: SplitNode = {
      id: "s-root", type: "split", direction: "horizontal",
      children: [leaf("a"), inner], sizes: [0.5, 0.5],
    };
    const layout: WorkspaceLayout = { root, activeSessionId: "c" };

    const bp = toBlueprint(layout);
    const { root: rRoot, activeSessionId } = rehydrate(bp);

    const r = rRoot as SplitNode;
    expect(r.direction).toBe("horizontal");
    expect(r.sizes).toEqual([0.5, 0.5]);
    const rInner = r.children[1] as SplitNode;
    expect(rInner.direction).toBe("vertical");
    expect(rInner.sizes).toEqual([0.3, 0.7]);
    const [rb, rc] = rInner.children as LeafNode[];
    expect(rb.session.kind).toBe("terminal");
    expect(rb.session.name).toBe("logs");
    // ids are regenerated, active is mapped back by in-order index
    expect(activeSessionId).toBe(rc.session.sessionId);
  });

  it("restores a chat as a chat that waits for a message", () => {
    const chat = leaf("a");
    chat.session.launchOptions = { chat: true };
    const { root } = rehydrate(toBlueprint({ root: chat, activeSessionId: "a" }));
    expect((root as LeafNode).session).toMatchObject({ status: "idle", launchOptions: { chat: true } });
  });

  it("round-trips a single-leaf root", () => {
    const layout: WorkspaceLayout = { root: leaf("a"), activeSessionId: "a" };
    const { root, activeSessionId } = rehydrate(toBlueprint(layout));
    expect(root?.type).toBe("leaf");
    expect(activeSessionId).toBe((root as LeafNode).session.sessionId);
  });

  it("round-trips an empty (null) root", () => {
    const { root, activeSessionId } = rehydrate(toBlueprint({ root: null, activeSessionId: "" }));
    expect(root).toBeNull();
    expect(activeSessionId).toBe("");
  });

  it("migrates a legacy flat blueprint into an N-ary split", () => {
    const legacy = {
      sessions: [{ kind: "agent" as const }, { kind: "terminal" as const, name: "sh" }],
      direction: "vertical" as const,
      activeIndex: 1,
      sizes: [0.4, 0.6],
    };
    const bp = migrateBlueprint(legacy);
    expect(bp.root?.type).toBe("split");
    const split = bp.root as { type: "split"; direction: string; sizes: number[]; children: { type: string; kind?: string; name?: string }[] };
    expect(split.direction).toBe("vertical");
    expect(split.sizes).toEqual([0.4, 0.6]);
    expect(split.children.map((c) => c.kind)).toEqual(["agent", "terminal"]);
    expect(bp.activeIndex).toBe(1);
  });

  it("migrates a legacy single-session blueprint into a leaf", () => {
    const bp = migrateBlueprint({ sessions: [{ kind: "agent" as const }], direction: "horizontal" as const, activeIndex: 0 });
    expect(bp.root?.type).toBe("leaf");
  });

  it("migrates a legacy empty blueprint into null root", () => {
    const bp = migrateBlueprint({ sessions: [], direction: "horizontal" as const, activeIndex: -1 });
    expect(bp.root).toBeNull();
  });

  it("passes a tree blueprint through migrateBlueprint untouched", () => {
    const treeBp = toBlueprint({ root: leaf("a"), activeSessionId: "a" });
    expect(migrateBlueprint(treeBp)).toEqual(treeBp);
  });

  it("round-trips launchOptions on a leaf through blueprint + rehydrate", () => {
    const layout = {
      root: makeLeaf({
        sessionId: "s1", kind: "agent", status: "working",
        launchOptions: { model: "sonnet", planMode: true },
      }),
      activeSessionId: "s1",
    };
    const bp = toBlueprint(layout);
    const back = rehydrate(bp);
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.launchOptions).toEqual({ model: "sonnet", planMode: true });
  });

  it("round-trips claudeSessionId/claudeSessionStarted through blueprint + rehydrate, unchanged", () => {
    const layout = {
      root: makeLeaf({
        sessionId: "s1", kind: "agent", status: "working",
        claudeSessionId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        claudeSessionStarted: true,
      }),
      activeSessionId: "s1",
    };
    const bp = toBlueprint(layout);
    const back = rehydrate(bp);
    const leaf2 = collectLeaves(back.root)[0];
    // Unlike sessionId (always regenerated on rehydrate), claudeSessionId must
    // survive verbatim — it's what --resume is keyed on across app restarts.
    expect(leaf2.session.claudeSessionId).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(leaf2.session.claudeSessionStarted).toBe(true);
  });

  it("leaves claudeSessionId/claudeSessionStarted undefined for a session that never had one", () => {
    const layout = { root: makeLeaf({ sessionId: "s1", kind: "terminal", status: "working" }), activeSessionId: "s1" };
    const back = rehydrate(toBlueprint(layout));
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.claudeSessionId).toBeUndefined();
    expect(leaf2.session.claudeSessionStarted).toBeUndefined();
  });

  it("round-trips agentSessionStarted through blueprint + rehydrate, unchanged", () => {
    const layout = {
      root: makeLeaf({
        sessionId: "s1", kind: "agent", status: "working",
        agentSessionStarted: true,
      }),
      activeSessionId: "s1",
    };
    const bp = toBlueprint(layout);
    const back = rehydrate(bp);
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.agentSessionStarted).toBe(true);
  });

  it("leaves agentSessionStarted undefined for a session that never had one", () => {
    const layout = { root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" };
    const back = rehydrate(toBlueprint(layout));
    const leaf2 = collectLeaves(back.root)[0];
    expect(leaf2.session.agentSessionStarted).toBeUndefined();
  });

  it("round-trips the session's Claude account inside its launch options", () => {
    const layout = {
      root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", launchOptions: { accountId: "p-1" } }),
      activeSessionId: "s1",
    };
    const back = rehydrate(toBlueprint(layout));
    expect(collectLeaves(back.root)[0].session.launchOptions?.accountId).toBe("p-1");
  });

  it("round-trips scrollbackId through blueprint + rehydrate, unchanged", () => {
    const layout = {
      root: makeLeaf({
        sessionId: "s1", kind: "terminal", status: "working",
        scrollbackId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
      }),
      activeSessionId: "s1",
    };
    const bp = toBlueprint(layout);
    const back = rehydrate(bp);
    const leaf2 = collectLeaves(back.root)[0];
    // Like claudeSessionId, scrollbackId must survive verbatim — it's the key a
    // restarted app uses to find the same local scrollback file.
    expect(leaf2.session.scrollbackId).toBe("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");
  });

  it("backfills a fresh scrollbackId for a blueprint saved before scrollback persistence existed", () => {
    const bp: RestorableLayout = { root: { type: "leaf", kind: "terminal" }, activeIndex: 0 };
    const back = rehydrate(bp);
    const leaf = collectLeaves(back.root)[0];
    expect(leaf.session.scrollbackId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("backfills a fresh claudeSessionId for an agent blueprint saved before resume support existed", () => {
    const bp: RestorableLayout = { root: { type: "leaf", kind: "agent" }, activeIndex: 0 };
    const back = rehydrate(bp);
    const leaf = collectLeaves(back.root)[0];
    expect(leaf.session.claudeSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(leaf.session.claudeSessionStarted).toBeUndefined();
  });

  it("keeps when an agent finished, and starts it without a turn", () => {
    const finished: LeafNode = {
      id: "n-a",
      type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "idle", finishedAt: 42, turnStarted: true },
    };
    const { root } = rehydrate(toBlueprint({ root: finished, activeSessionId: "a" }));
    expect((root as LeafNode).session).toMatchObject({ finishedAt: 42, status: "working" });
    expect((root as LeafNode).session.turnStarted).toBeUndefined();
  });

  it("round-trips a flagged session", () => {
    const flaggedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working", flagged: true },
    };
    const layout: WorkspaceLayout = { root: flaggedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.flagged).toBe(true);
  });

  it("does not set flagged on a session that was not flagged", () => {
    const unflaggedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working" },
    };
    const layout: WorkspaceLayout = { root: unflaggedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.flagged).toBeUndefined();
  });

  it("round-trips a muted session", () => {
    const mutedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working", muted: true },
    };
    const layout: WorkspaceLayout = { root: mutedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.muted).toBe(true);
  });

  it("does not set muted on a session that was not muted", () => {
    const unmutedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working" },
    };
    const layout: WorkspaceLayout = { root: unmutedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.muted).toBeUndefined();
  });

  it("round-trips a handoff note", () => {
    const notedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working", handoffNote: "check the flaky test before merging" },
    };
    const layout: WorkspaceLayout = { root: notedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.handoffNote).toBe("check the flaky test before merging");
  });

  it("omits handoffNote when not set", () => {
    const unnotedLeaf: LeafNode = {
      id: "n-a", type: "leaf",
      session: { sessionId: "a", kind: "agent", status: "working" },
    };
    const layout: WorkspaceLayout = { root: unnotedLeaf, activeSessionId: "a" };
    const { root } = rehydrate(toBlueprint(layout));
    expect((root as LeafNode).session.handoffNote).toBeUndefined();
  });

  it("round-trips logCommand/logArgs/logCwd through blueprint + rehydrate, unlike scriptCommand", () => {
    const session = makeLeaf({
      sessionId: "s1",
      kind: "log",
      status: "working",
      logCommand: "pwsh.exe",
      logArgs: ["-Command", "tail -f build.log"],
      logCwd: "/repo",
    });
    const layout: WorkspaceLayout = { root: session, activeSessionId: "s1" };

    const bp = toBlueprint(layout);
    const { root } = rehydrate(bp);

    expect((root as LeafNode).session.kind).toBe("log");
    expect((root as LeafNode).session.logCommand).toBe("pwsh.exe");
    expect((root as LeafNode).session.logArgs).toEqual(["-Command", "tail -f build.log"]);
    expect((root as LeafNode).session.logCwd).toBe("/repo");
  });

  it("omits logCommand/logArgs/logCwd when not set", () => {
    const session = makeLeaf({ sessionId: "s1", kind: "terminal", status: "working" });
    const layout: WorkspaceLayout = { root: session, activeSessionId: "s1" };

    const bp = toBlueprint(layout);
    const { root } = rehydrate(bp);

    expect((root as LeafNode).session.logCommand).toBeUndefined();
    expect((root as LeafNode).session.logArgs).toBeUndefined();
    expect((root as LeafNode).session.logCwd).toBeUndefined();
  });

  it("round-trips logInvocation/logFolder through blueprint + rehydrate (#422)", () => {
    const session = makeLeaf({
      sessionId: "s1",
      kind: "log",
      status: "working",
      logCommand: "ssh",
      logArgs: ["-t", "host", "bash -s"],
      logInvocation: "tail -f build.log",
      logFolder: "/repo",
    });
    const layout: WorkspaceLayout = { root: session, activeSessionId: "s1" };

    const { root } = rehydrate(toBlueprint(layout));

    expect((root as LeafNode).session.logInvocation).toBe("tail -f build.log");
    expect((root as LeafNode).session.logFolder).toBe("/repo");
  });

  it("round-trips a pane's own agentId through blueprint + rehydrate", () => {
    const layout: WorkspaceLayout = {
      root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working", agentId: "opencode" }),
      activeSessionId: "s1",
    };
    const back = rehydrate(toBlueprint(layout));
    expect(collectLeaves(back.root)[0].session.agentId).toBe("opencode");
  });
});

describe("assignPaneAgents", () => {
  it("gives agent panes saved before per-pane agents the workspace's agent", () => {
    const bp: RestorableLayout = {
      root: {
        type: "split", direction: "horizontal", sizes: [0.5, 0.5],
        children: [{ type: "leaf", kind: "agent" }, { type: "leaf", kind: "terminal" }],
      },
      activeIndex: 0,
    };
    const leaves = collectLeaves(rehydrate(assignPaneAgents(bp, "codex")).root);
    expect(leaves[0].session.agentId).toBe("codex");
    expect(leaves[1].session.agentId).toBeUndefined();
  });

  it("keeps the agent a pane already has", () => {
    const bp: RestorableLayout = { root: { type: "leaf", kind: "agent", agentId: "opencode" }, activeIndex: 0 };
    expect(assignPaneAgents(bp, "claude")).toEqual(bp);
  });

  it("passes an empty blueprint through", () => {
    const bp: RestorableLayout = { root: null, activeIndex: -1 };
    expect(assignPaneAgents(bp, "claude")).toEqual(bp);
  });
});
