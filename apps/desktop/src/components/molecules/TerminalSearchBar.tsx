import { useEffect, useRef } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X } from "lucide-react";
import { TooltipIconButton } from "@/components/molecules/TooltipIconButton";
import type { SearchToggles } from "@/lib/terminalSearch";

type Props = {
  query: string;
  onQueryChange: (query: string) => void;
  status: string;
  hasResults: boolean;
  toggles: SearchToggles;
  onTogglesChange: (toggles: SearchToggles) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
  /** Bump to re-focus the input while the bar is already open. */
  focusRequest?: number;
};

const TOGGLES = [
  { key: "caseSensitive", icon: CaseSensitive, label: "Match case" },
  { key: "wholeWord", icon: WholeWord, label: "Match whole word" },
  { key: "regex", icon: Regex, label: "Use regular expression" },
] as const;

export function TerminalSearchBar({
  query,
  onQueryChange,
  status,
  hasResults,
  toggles,
  onTogglesChange,
  onNext,
  onPrev,
  onClose,
  focusRequest,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [focusRequest]);

  return (
    <div
      className="absolute right-3 top-2 z-20 flex items-center gap-1 rounded-md bg-card/95 px-2 py-1 shadow-[var(--elevation-2)] backdrop-blur-sm focus-ring"
      style={{ minWidth: "220px" }}
    >
      <input
        id="terminal-search"
        aria-label="Search terminal"
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.shiftKey ? onPrev() : onNext();
          if (e.key === "Escape") onClose();
        }}
        placeholder="Search…"
        className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground"
      />
      <span role="status" className="shrink-0 font-mono text-xs text-subtle-foreground tabular-nums">
        {status}
      </span>
      {TOGGLES.map(({ key, icon, label }) => (
        <TooltipIconButton
          key={key}
          icon={icon}
          label={label}
          size="sm"
          pressed={toggles[key]}
          onClick={() => onTogglesChange({ ...toggles, [key]: !toggles[key] })}
        />
      ))}
      <TooltipIconButton icon={ChevronUp} label="Previous (Shift+Enter)" size="sm" onClick={onPrev} disabled={!hasResults} />
      <TooltipIconButton icon={ChevronDown} label="Next (Enter)" size="sm" onClick={onNext} disabled={!hasResults} />
      <TooltipIconButton icon={X} label="Close (Escape)" size="sm" onClick={onClose} />
    </div>
  );
}
