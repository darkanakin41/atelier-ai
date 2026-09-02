import { useEffect, useState } from "react";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { GitBranchList } from "@/components/organisms/GitBranchList";
import { GitCommitList } from "@/components/organisms/GitCommitList";

type Props = {
  folder: string;
  remoteHost?: string;
};

const PLACEHOLDER_SECTIONS = ["Worktrees"] as const;

export function GitPanel({ folder, remoteHost }: Props) {
  const [isRepo, setIsRepo] = useState(false);

  useEffect(() => {
    setIsRepo(false);
    let cancelled = false;
    readGitRepoInfo(folder, remoteHost)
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
        <div className="flex flex-col gap-1">
          <Eyebrow tone="section">Branches</Eyebrow>
          <GitBranchList folder={folder} remoteHost={remoteHost} />
        </div>
        <div className="flex flex-col gap-1">
          <Eyebrow tone="section">Commits</Eyebrow>
          <GitCommitList folder={folder} remoteHost={remoteHost} />
        </div>
        {PLACEHOLDER_SECTIONS.map((section) => (
          <div key={section} className="flex flex-col gap-1">
            <Eyebrow tone="section">{section}</Eyebrow>
            <p className="font-mono text-micro text-subtle-foreground">Nothing here yet.</p>
          </div>
        ))}
      </div>
    </ConsoleCard>
  );
}
