import { useEffect, useState } from "react";
import { readGitCommitGraph, type GraphCommit } from "@/lib/gitGraph";
import { layoutCommitGraph } from "@/lib/gitGraphLayout";
import { Chip } from "@/components/atoms/Chip";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = {
  folder: string;
  remoteHost?: string;
};

const ROW_HEIGHT = 28;
const LANE_WIDTH = 14;
const NODE_RADIUS = 3;
const LANE_COLORS = ["#f0742a", "#3b82f6", "#22c55e", "#a855f7", "#eab308", "#ec4899"];

function laneColor(lane: number): string {
  return LANE_COLORS[lane % LANE_COLORS.length];
}

export function GitGraphSection({ folder, remoteHost }: Props) {
  const [commits, setCommits] = useState<GraphCommit[] | null>(null);

  useEffect(() => {
    setCommits(null);
    let cancelled = false;
    readGitCommitGraph(folder, remoteHost)
      .then((result) => {
        if (!cancelled) setCommits(result);
      })
      .catch(() => {
        if (!cancelled) setCommits([]);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);

  if (commits === null) return null;

  if (commits.length === 0) {
    return <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>;
  }

  const nodes = layoutCommitGraph(commits);
  const rowByHash = new Map(nodes.map((n) => [n.commit.hash, n]));
  const laneCount = Math.max(...nodes.map((n) => Math.max(n.lane, ...n.parentLanes, 0))) + 1;
  const graphWidth = laneCount * LANE_WIDTH;

  return (
    <div className={cn("relative flex flex-col gap-0.5", SCROLLABLE_LIST)}>
      <svg
        role="img"
        aria-label="Commit graph"
        width={graphWidth}
        height={nodes.length * ROW_HEIGHT}
        className="absolute left-0 top-0"
      >
        {nodes.map((node) =>
          node.commit.parents.map((parentHash, i) => {
            const parentNode = rowByHash.get(parentHash);
            // Prefer the parent's own confirmed lane once it's been laid out —
            // `parentLanes[i]` is only a prediction made at the time this
            // commit was processed, and a diamond merge (two lanes converging
            // on the same parent) can leave that prediction stale once
            // `layoutCommitGraph` frees the losing lane. Fall back to the
            // prediction only when the parent falls outside the fetched
            // window (history truncated by GRAPH_COMMIT_LIMIT).
            const parentLane = parentNode?.lane ?? node.parentLanes[i];
            const y1 = node.row * ROW_HEIGHT + ROW_HEIGHT / 2;
            const x1 = node.lane * LANE_WIDTH + LANE_WIDTH / 2;
            const y2 = (parentNode?.row ?? node.row + 1) * ROW_HEIGHT + ROW_HEIGHT / 2;
            const x2 = parentLane * LANE_WIDTH + LANE_WIDTH / 2;
            return (
              <path
                key={`${node.commit.hash}-${parentHash}`}
                d={`M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`}
                fill="none"
                stroke={laneColor(node.lane)}
                strokeWidth={1.5}
              />
            );
          }),
        )}
        {nodes.map((node) => (
          <circle
            key={node.commit.hash}
            cx={node.lane * LANE_WIDTH + LANE_WIDTH / 2}
            cy={node.row * ROW_HEIGHT + ROW_HEIGHT / 2}
            r={NODE_RADIUS}
            fill={laneColor(node.lane)}
          />
        ))}
      </svg>
      <div className="flex flex-col" style={{ paddingLeft: graphWidth }}>
        {nodes.map((node) => (
          <div
            key={node.commit.hash}
            className="flex flex-col justify-center gap-0.5 px-1"
            style={{ height: ROW_HEIGHT }}
          >
            <div className="flex items-center gap-1.5 font-mono text-micro">
              <span className="text-subtle-foreground">{node.commit.hash.slice(0, 7)}</span>
              {node.commit.refs.map((ref) => (
                <Chip key={ref} tone="info" variant="outline" size="2xs" className="font-mono">
                  {ref}
                </Chip>
              ))}
              <span className="truncate text-foreground">{node.commit.message}</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-micro text-subtle-foreground">
              <span>{node.commit.author}</span>
              <span title={node.commit.date}>{formatRelativeTime(Date.parse(node.commit.date))}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
