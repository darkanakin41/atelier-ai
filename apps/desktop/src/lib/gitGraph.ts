import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GraphCommit = {
  hash: string;
  parents: string[];
  refs: string[];
  author: string;
  date: string;
  message: string;
};

export const GRAPH_COMMIT_LIMIT = 200;

export function readGitCommitGraph(folder: string, remoteHost?: string): Promise<GraphCommit[]> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_commit_graph", "read_remote_git_commit_graph", {
    folder,
    limit: GRAPH_COMMIT_LIMIT,
  });
  return invokeList<GraphCommit>(cmd, args);
}
