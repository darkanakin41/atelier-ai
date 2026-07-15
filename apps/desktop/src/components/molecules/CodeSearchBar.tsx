import { useEffect, useRef, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { IconButton } from "@/components/atoms/IconButton";

type Props = {
  query: string;
  onQueryChange: (query: string) => void;
  matchCount: number;
  currentIndex: number;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
};

export function CodeSearchBar({ query, onQueryChange, matchCount, currentIndex, onNext, onPrev, onClose }: Props) {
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
      <Search className="size-2.5 shrink-0 text-muted-foreground/40" />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Find in file"
        aria-label="Find in file"
        className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/40"
      />
      <span className="shrink-0 font-mono text-[9px] text-muted-foreground/50">
        {matchCount > 0 ? `${currentIndex + 1}/${matchCount}` : query ? "0/0" : ""}
      </span>
      <IconButton icon={ChevronUp} onClick={onPrev} disabled={matchCount === 0} title="Previous match" />
      <IconButton icon={ChevronDown} onClick={onNext} disabled={matchCount === 0} title="Next match" />
      <IconButton icon={X} onClick={onClose} title="Close search" />
    </div>
  );
}
