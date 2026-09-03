import { describe, it, expect } from "vitest";
import { layoutCommitGraph } from "./gitGraphLayout";
import type { GraphCommit } from "./gitGraph";

function commit(hash: string, parents: string[]): GraphCommit {
  return { hash, parents, refs: [], author: "Jane Doe", date: "2024-01-01T00:00:00+00:00", message: hash };
}

describe("layoutCommitGraph", () => {
  it("keeps a linear chain of commits in a single lane", () => {
    const commits = [commit("c3", ["c2"]), commit("c2", ["c1"]), commit("c1", [])];
    const nodes = layoutCommitGraph(commits);
    expect(nodes.map((n) => n.lane)).toEqual([0, 0, 0]);
    expect(nodes[0].parentLanes).toEqual([0]);
    expect(nodes[2].parentLanes).toEqual([]);
  });

  it("assigns row indexes matching input order", () => {
    const commits = [commit("c2", ["c1"]), commit("c1", [])];
    const nodes = layoutCommitGraph(commits);
    expect(nodes.map((n) => n.row)).toEqual([0, 1]);
  });

  it("opens a second lane for a merge commit's second parent", () => {
    const commits = [commit("merge", ["base", "feature"]), commit("feature", ["base"]), commit("base", [])];
    const nodes = layoutCommitGraph(commits);

    const merge = nodes[0];
    expect(merge.lane).toBe(0);
    expect(merge.parentLanes).toEqual([0, 1]);

    const feature = nodes[1];
    expect(feature.lane).toBe(1);
    expect(feature.parentLanes).toEqual([1]);

    const base = nodes[2];
    expect(base.lane).toBe(0);
  });

  it("reuses a freed lane for an unrelated root commit", () => {
    const commits = [commit("a", []), commit("b", [])];
    const nodes = layoutCommitGraph(commits);
    expect(nodes.map((n) => n.lane)).toEqual([0, 0]);
  });

  it("returns an empty array for no commits", () => {
    expect(layoutCommitGraph([])).toEqual([]);
  });

  it("frees the loser lane once two lanes converge on the same parent, instead of leaking it forever", () => {
    // Two diamonds back to back: each is a merge with a feature branch that
    // rejoins the same base. Without reclaiming the "loser" lane left over
    // from each diamond's convergence, every subsequent diamond would need a
    // brand new lane, growing lane count unboundedly across a long history.
    const commits = [
      commit("m1", ["base1", "feat1"]),
      commit("feat1", ["base1"]),
      commit("base1", []),
      commit("m2", ["base2", "feat2"]),
      commit("feat2", ["base2"]),
      commit("base2", []),
    ];
    const nodes = layoutCommitGraph(commits);
    const maxLane = Math.max(...nodes.map((n) => n.lane));
    expect(maxLane).toBe(1);
  });

  it("assigns a lane for a parent that falls outside the fetched commit window, without throwing", () => {
    // GRAPH_COMMIT_LIMIT truncates history, so the oldest fetched commit's
    // parent is routinely absent from the input — layout must still succeed.
    const commits = [commit("head", ["truncated-ancestor"])];
    const nodes = layoutCommitGraph(commits);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].lane).toBe(0);
    expect(nodes[0].parentLanes).toEqual([0]);
  });
});
