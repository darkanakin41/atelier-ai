import { useMemo, useState } from "react";
import { OutputLines } from "@/components/molecules/OutputLines";
import { Button } from "@/components/ui/button";
import { outputLines, type CheckResult } from "@/lib/projectCheck";
import { copyText } from "@/lib/terminalClipboard";

const END_LINES = 40;
const count = (n: number) => n.toLocaleString("en-US");

/** What a check printed, the end first: that is where test tools print the failures. */
export function CheckOutput({ result: { command, output, totalLines = 0 } }: { result: CheckResult }) {
  const [showAll, setShowAll] = useState(false);
  const lines = useMemo(() => outputLines(output ?? ""), [output]);
  const shown = useMemo(() => (showAll ? lines : lines.slice(-END_LINES)), [showAll, lines]);

  if (output === undefined) return <p className="text-xs text-muted-foreground">The output is no longer available. Run the check again to see it.</p>;
  if (lines.length === 0) return <p className="text-xs text-muted-foreground">The command printed nothing.</p>;

  const isCut = totalLines > lines.length;
  const hasMore = lines.length > END_LINES;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <OutputLines key={String(showAll)} label={`Output of ${command}`} lines={shown} className={showAll ? "max-h-[50vh]" : "max-h-[30vh]"} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {hasMore && !showAll && <span>Showing the end of the output.</span>}
        {isCut && <span>{`Only the last ${count(lines.length)} of ${count(totalLines)} lines were kept.`}</span>}
        {hasMore && (
          <Button size="xs" variant="ghost" aria-expanded={showAll} onClick={() => setShowAll((all) => !all)}>
            {showAll ? "Show the end only" : isCut ? `Show the last ${count(lines.length)} lines` : `Show all ${count(lines.length)} lines`}
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={() => copyText(output)}>
          Copy
        </Button>
      </div>
    </div>
  );
}
