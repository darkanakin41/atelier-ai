import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { Input } from "@/components/ui/input";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { listGitBranches, type GitBranch } from "@/lib/gitBranches";
import { useAsyncList } from "@/lib/useAsyncList";
import { cn } from "@/lib/utils";

type Props = {
  folder: string;
  remoteHost?: string;
  /** The base in use. */
  base: string | null;
  disabled: boolean;
  onPick: (branch: string) => void;
};

/** The branches that can be the base of the one checked out, with a field to filter them. */
export function BranchBaseList({ folder, remoteHost, base, disabled, onPick }: Props) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const { data, status, error, reload } = useAsyncList<GitBranch>(() => listGitBranches(folder, remoteHost), {
    deps: [folder, remoteHost],
  });

  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return data.filter((branch) => !branch.isCurrent && words.every((word) => branch.name.toLowerCase().includes(word)));
  }, [data, query]);

  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, matches]);

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing || matches.length === 0) return;
    if (event.key === "ArrowDown") setActiveIndex((activeIndex + 1) % matches.length);
    else if (event.key === "ArrowUp") setActiveIndex((activeIndex - 1 + matches.length) % matches.length);
    else if (event.key === "Enter") {
      if (!disabled) onPick(matches[activeIndex].name);
    } else return;
    event.preventDefault();
  };

  return (
    <>
      <Input
        id={`${id}-filter`}
        role="combobox"
        aria-label="Filter branches"
        aria-expanded={matches.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={matches.length > 0 ? `${id}-${activeIndex}` : undefined}
        aria-autocomplete="list"
        placeholder="Filter branches"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
        className="font-mono text-xs"
      />
      {status !== "ready" ? (
        <AsyncStatusIndicator status={status} error={error} onRetry={reload} subject="branches" />
      ) : matches.length === 0 ? (
        <p role="status" className="px-1 font-mono text-xs text-subtle-foreground">
          {query.trim() ? "No branch matches." : "There is no other branch."}
        </p>
      ) : (
        <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label="Branches" className={cn("flex flex-col", SCROLLABLE_LIST)}>
          {matches.map((branch, index) => (
            // The field keeps the focus and handles the keys.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <li
              key={`${branch.isRemote} ${branch.name}`}
              id={`${id}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              aria-disabled={disabled}
              title={branch.name}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActiveIndex(index)}
              onClick={() => !disabled && onPick(branch.name)}
              className={cn(
                "flex shrink-0 cursor-pointer items-center gap-2 rounded px-1.5 py-1 font-mono text-xs text-muted-foreground",
                index === activeIndex && "bg-surface-2 text-foreground",
                disabled && "cursor-default opacity-50",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{branch.name}</span>
              {branch.name === base && <span className="shrink-0 text-subtle-foreground">current base</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
