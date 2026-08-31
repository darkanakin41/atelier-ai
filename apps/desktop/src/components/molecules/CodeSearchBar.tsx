import { useEffect, useRef, type KeyboardEvent } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Regex, Search, X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { CodeSearchStatus } from "@/lib/useCodeSearchMatches";

const STATUS_LABEL: Record<Exclude<CodeSearchStatus, "ok">, string> = {
  timeout: "search timed out",
  failed: "search failed",
};

function searchStatusText(status: CodeSearchStatus, query: string, matchCount: number, currentIndex: number): string {
  if (status !== "ok") return STATUS_LABEL[status];
  if (matchCount > 0) return `${currentIndex + 1}/${matchCount}`;
  return query ? "0/0" : "";
}

type Props = {
  query: string;
  onQueryChange: (query: string) => void;
  matchCount: number;
  currentIndex: number;
  status: CodeSearchStatus;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  caseSensitive: boolean;
  onCaseSensitiveChange: (caseSensitive: boolean) => void;
  regex: boolean;
  onRegexChange: (regex: boolean) => void;
};

export function CodeSearchBar({
  query,
  onQueryChange,
  matchCount,
  currentIndex,
  status,
  onNext,
  onPrev,
  onClose,
  caseSensitive,
  onCaseSensitiveChange,
  regex,
  onRegexChange,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) onPrev();
      else onNext();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border bg-muted/20 px-2 py-1">
      <Search className="size-2.5 shrink-0 text-subtle-foreground" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Find in file"
        aria-label="Find in file"
        className="min-w-0 flex-1 bg-transparent font-mono text-micro text-foreground outline-none placeholder:text-subtle-foreground"
      />
      <span className="shrink-0 font-mono text-micro text-subtle-foreground">
        {searchStatusText(status, query, matchCount, currentIndex)}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            icon={CaseSensitive}
            onClick={() => onCaseSensitiveChange(!caseSensitive)}
            pressed={caseSensitive}
            label="Match case"
          />
        </TooltipTrigger>
        <TooltipContent>Match case</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton
            icon={Regex}
            onClick={() => onRegexChange(!regex)}
            pressed={regex}
            label="Use regular expression"
          />
        </TooltipTrigger>
        <TooltipContent>Use regular expression</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton icon={ChevronUp} onClick={onPrev} disabled={matchCount === 0} label="Previous match" />
        </TooltipTrigger>
        <TooltipContent>Previous match</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton icon={ChevronDown} onClick={onNext} disabled={matchCount === 0} label="Next match" />
        </TooltipTrigger>
        <TooltipContent>Next match</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <IconButton icon={X} onClick={onClose} label="Close search" />
        </TooltipTrigger>
        <TooltipContent>Close search</TooltipContent>
      </Tooltip>
    </div>
  );
}
