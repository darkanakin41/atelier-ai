import type { GraphCommit } from "@/lib/gitGraph";

export type GraphNode = {
  commit: GraphCommit;
  row: number;
  lane: number;
  parentLanes: number[];
};

// Assigns each commit a lane (column), matching `git log --graph`: a commit
// takes over the lane its child left "expecting" it (by hash), so a straight
// line of ancestry stays in one lane, and a lane only forks/frees when
// branches actually diverge or end. `parentLanes[i]` is a *prediction* of the
// lane `commit.parents[i]` will occupy — callers should prefer that parent's
// own confirmed `lane` once it's been laid out (see `GitGraphSection`), since
// a diamond merge (two lanes converging on the same parent) can make the
// prediction stale — `dedupeLanes` below resolves that ambiguity as soon as
// it's detected, in favor of whichever lane already held it first.
export function layoutCommitGraph(commits: GraphCommit[]): GraphNode[] {
  const lanes: Array<string | null> = [];

  const takeLaneFor = (hash: string): number => {
    const existing = lanes.indexOf(hash);
    if (existing !== -1) return existing;
    const free = lanes.indexOf(null);
    if (free !== -1) return free;
    lanes.push(null);
    return lanes.length - 1;
  };

  // Once two lanes end up expecting the same parent hash (a diamond: two
  // children of one commit, laid out on different lanes), only the
  // lowest-index lane can ever actually be resolved — `takeLaneFor` always
  // matches the first occurrence. Freeing the rest immediately (rather than
  // leaving them permanently "stuck" expecting a hash that will never look
  // them up again) keeps lane count proportional to concurrently open
  // branches instead of growing unboundedly across a long, merge-heavy history.
  const dedupeLanes = () => {
    for (let lane = 0; lane < lanes.length; lane++) {
      const hash = lanes[lane];
      if (hash !== null && lanes.indexOf(hash) !== lane) lanes[lane] = null;
    }
  };

  return commits.map((commit, row) => {
    const lane = takeLaneFor(commit.hash);
    const [firstParent, ...restParents] = commit.parents;
    const parentLanes: number[] = [];

    lanes[lane] = firstParent ?? null;
    if (firstParent) parentLanes.push(lane);

    for (const parent of restParents) {
      const parentLane = takeLaneFor(parent);
      lanes[parentLane] = parent;
      parentLanes.push(parentLane);
    }

    dedupeLanes();

    return { commit, row, lane, parentLanes };
  });
}
