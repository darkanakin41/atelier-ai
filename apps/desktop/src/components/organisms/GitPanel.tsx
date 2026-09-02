import { useEffect, useState } from "react";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { Eyebrow } from "@/components/atoms/Eyebrow";

type Props = {
  folder: string;
  remoteHost?: string;
};

const SECTIONS = ["Branches", "Commits", "Worktrees"] as const;

export function GitPanel({ folder, remoteHost }: Props) {
  const [isRepo, setIsRepo] = useState(false);

  useEffect(() => {
    setIsRepo(false);
    // read_git_repo_info opens the repo in-process via git2 on the local
    // filesystem — a remote workspace's folder lives on the SSH host, so
    // there's no way to tell yet whether it's a repo (matching the same
    // local-only limit start_git_watch takes for a remote workspace).
    if (remoteHost) return;

    let cancelled = false;
    readGitRepoInfo(folder)
      .then((info) => {
        if (!cancelled) setIsRepo(info.isRepo);
      })
      .catch(() => {
        if (!cancelled) setIsRepo(false);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);

  if (!isRepo) return null;

  return (
    <ConsoleCard className="mx-2 mt-2 flex shrink-0 flex-col">
      <ConsoleCardHeader label="Git" />
      <div className="flex flex-col gap-3 px-3 py-2">
        {SECTIONS.map((section) => (
          <div key={section} className="flex flex-col gap-1">
            <Eyebrow tone="section">{section}</Eyebrow>
            <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>
          </div>
        ))}
      </div>
    </ConsoleCard>
  );
}
