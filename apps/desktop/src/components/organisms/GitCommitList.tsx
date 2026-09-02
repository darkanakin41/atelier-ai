import { useEffect, useRef, useState, type UIEvent } from "react";
import { readGitCommitDiff, readGitCommitLog, COMMIT_LOG_PAGE_SIZE, type GitCommit } from "@/lib/gitCommits";
import type { FileDiff } from "@/lib/gitDiff";
import { isScrolledNearBottom } from "@/lib/scroll";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/time";
import { CommitDiffView } from "@/components/organisms/CommitDiffView";

type Props = {
  folder: string;
  remoteHost?: string;
};

export function GitCommitList({ folder, remoteHost }: Props) {
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diffFiles, setDiffFiles] = useState<FileDiff[] | null>(null);
  const loadingMoreRef = useRef(false);
  // Bumped on every folder/remoteHost switch so an in-flight page fetch from
  // the previous workspace — which would otherwise append its result onto the
  // new workspace's list — is recognized as stale and discarded.
  const loadGenerationRef = useRef(0);
  // Tracks which commit's diff is currently wanted, so an out-of-order
  // response (e.g. clicking commit A then B, with A's fetch resolving last)
  // can't overwrite B's diff.
  const diffRequestRef = useRef<string | null>(null);

  useEffect(() => {
    const generation = ++loadGenerationRef.current;
    loadingMoreRef.current = false;
    diffRequestRef.current = null;
    setCommits([]);
    setPage(0);
    setHasMore(true);
    setLoadingMore(false);
    setSelectedHash(null);
    setDiffFiles(null);

    readGitCommitLog(folder, 0, remoteHost)
      .then((result) => {
        if (generation !== loadGenerationRef.current) return;
        setCommits(result);
        setHasMore(result.length === COMMIT_LOG_PAGE_SIZE);
      })
      .catch(() => {
        if (generation !== loadGenerationRef.current) return;
        setCommits([]);
        setHasMore(false);
      });
  }, [folder, remoteHost]);

  const loadMore = () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const generation = loadGenerationRef.current;
    const nextPage = page + 1;
    readGitCommitLog(folder, nextPage, remoteHost)
      .then((result) => {
        if (generation !== loadGenerationRef.current) return;
        setCommits((prev) => [...prev, ...result]);
        setPage(nextPage);
        setHasMore(result.length === COMMIT_LOG_PAGE_SIZE);
      })
      .catch(() => {
        if (generation === loadGenerationRef.current) setHasMore(false);
      })
      .finally(() => {
        if (generation === loadGenerationRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  };

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    if (isScrolledNearBottom(e.currentTarget)) loadMore();
  };

  const handleSelect = (hash: string) => {
    setSelectedHash(hash);
    setDiffFiles(null);
    diffRequestRef.current = hash;
    readGitCommitDiff(folder, hash, remoteHost)
      .then((files) => {
        if (diffRequestRef.current === hash) setDiffFiles(files);
      })
      .catch(() => {
        if (diffRequestRef.current === hash) setDiffFiles([]);
      });
  };

  if (selectedHash) {
    return (
      <CommitDiffView
        files={diffFiles}
        onBack={() => {
          diffRequestRef.current = null;
          setSelectedHash(null);
          setDiffFiles(null);
        }}
      />
    );
  }

  if (commits.length === 0) {
    return <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>;
  }

  return (
    <div onScroll={handleScroll} className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
      {commits.map((commit) => (
        <button
          key={commit.hash}
          type="button"
          onClick={() => handleSelect(commit.hash)}
          className="flex flex-col gap-0.5 rounded px-1 py-1 text-left hover:bg-surface-2"
        >
          <div className="flex items-center gap-1.5 font-mono text-micro">
            <span className="text-subtle-foreground">{commit.hash.slice(0, 7)}</span>
            <span className="truncate text-foreground">{commit.message}</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-micro text-subtle-foreground">
            <span>{commit.author}</span>
            <span title={commit.date}>{formatRelativeTime(Date.parse(commit.date))}</span>
          </div>
        </button>
      ))}
      {loadingMore && <p className="px-1 py-1 font-mono text-micro text-subtle-foreground">Loading…</p>}
    </div>
  );
}
