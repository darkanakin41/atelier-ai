import { InlineBanner } from "@/components/molecules/InlineBanner";
import { ignoredFilesText, type IgnoredFiles } from "@/lib/finishWorktree";

type Props = {
  /** Null when they could not be read. */
  ignored: IgnoredFiles | null;
};

/** Names what goes with a folder although git status does not show it. */
export function IgnoredFilesWarning({ ignored }: Props) {
  if (ignored?.count === 0) return null;
  const { title, names } = ignored
    ? ignoredFilesText(ignored)
    : {
        title: "The files that Git ignores could not be read",
        names: null,
      };
  return (
    <InlineBanner tone="attention" className="rounded-lg border px-3 py-2">
      <div className="flex min-w-0 flex-col gap-1 text-xs">
        <p className="font-medium text-foreground">{title}</p>
        {names ? <p className="font-mono break-words">{names}</p> : <p>Any in this folder, such as .env files, are deleted too.</p>}
      </div>
    </InlineBanner>
  );
}
