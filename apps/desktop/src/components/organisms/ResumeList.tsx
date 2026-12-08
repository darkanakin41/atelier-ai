import { useEffect, useId, useRef, useState } from "react";
import { Search } from "lucide-react";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { ResumeRow, type ResumeRowLayout } from "@/components/molecules/ResumeRow";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { RESUME_FILTERS, filterResumeItems, type ResumeFilter, type ResumeItem } from "@/lib/resumeItems";

const RESUME_PAGE_SIZE = 8;

const FILTER_LABELS: Record<ResumeFilter, string> = {
  all: "All",
  workspace: "Workspaces",
  project: "Projects",
  closed: "Closed",
};

const EMPTY_FOR_FILTER: Record<ResumeFilter, string> = {
  all: "Nothing to resume yet.",
  workspace: "Every workspace is live or closed.",
  project: "No projects yet.",
  closed: "No closed workspaces.",
};

type Props = {
  items: ResumeItem[];
  filter: ResumeFilter;
  onFilterChange: (filter: ResumeFilter) => void;
  layout?: ResumeRowLayout;
  onOpen: (item: ResumeItem) => void;
  onDismiss: (item: ResumeItem) => void;
};

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** One searchable list of recent workspaces, projects and closed workspaces to get back to. */
export function ResumeList({ items, filter, onFilterChange, layout = "table", onOpen, onDismiss }: Props) {
  const headingId = useId();
  const searchId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || isEditable(e.target)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const matches = filterResumeItems(items, filter, query);
  const shown = showAll ? matches : matches.slice(0, RESUME_PAGE_SIZE);
  const hidden = matches.length - shown.length;
  const rail = layout === "rail";

  const filterControl =
    layout === "compact" ? (
      <Select value={filter} onValueChange={(v) => onFilterChange(v as ResumeFilter)}>
        <SelectTrigger size="sm" aria-label="Show" className="font-mono text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {RESUME_FILTERS.map((f) => (
            <SelectItem key={f} value={f}>
              {f === "all" ? "All types" : FILTER_LABELS[f]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    ) : (
      <SegmentedControl ariaLabel="Show" value={filter} options={RESUME_FILTERS} labels={FILTER_LABELS} onChange={onFilterChange} />
    );

  const search = (
    <div
      className={cn(
        "flex h-8 min-w-0 items-center gap-2 rounded-md border border-border bg-background px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring",
        !rail && "max-w-[26rem] flex-1",
      )}
    >
      <Search aria-hidden="true" className="size-3.5 shrink-0 text-subtle-foreground" />
      <input
        id={searchId}
        ref={searchRef}
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setShowAll(false);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !query) return;
          e.stopPropagation();
          setQuery("");
        }}
        aria-label="Search workspaces, projects and closed workspaces"
        placeholder={rail ? "Search workspaces, projects, closed" : "Search workspaces, projects, closed workspaces"}
        className="min-w-0 flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-subtle-foreground"
      />
      <kbd className="rounded border border-b-2 border-border px-1 font-mono text-xs leading-4 text-muted-foreground">/</kbd>
    </div>
  );

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-8 flex-wrap items-center gap-3">
        <h2 id={headingId} className="m-0 text-[15px] leading-tight font-semibold">
          Resume
        </h2>
        <span className="font-mono text-xs text-subtle-foreground">
          {items.length} item{items.length === 1 ? "" : "s"}
        </span>
        {!rail && (
          <>
            <span className="flex-1" />
            {filterControl}
          </>
        )}
      </div>
      {rail ? (
        <>
          {search}
          <div>{filterControl}</div>
        </>
      ) : (
        <div className="flex">{search}</div>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        {matches.length === 0 ? (
          <p className="m-0 px-4 py-6 text-sm text-muted-foreground">
            {items.length === 0
              ? "Closed workspaces and past projects show up here."
              : query
                ? `Nothing matches "${query.trim()}".`
                : EMPTY_FOR_FILTER[filter]}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col p-0">
            {shown.map((item) => (
              <ResumeRow
                key={item.key}
                item={item}
                layout={layout}
                onOpen={() => onOpen(item)}
                onDismiss={item.kind === "closed" ? () => onDismiss(item) : undefined}
              />
            ))}
          </ul>
        )}
        {(hidden > 0 || !rail) && matches.length > 0 && (
          <div className="flex items-center gap-3 border-t border-border/60 px-3 py-2">
            {hidden > 0 && (
              <Button size="xs" variant="ghost" onClick={() => setShowAll(true)}>
                Show {hidden} more
              </Button>
            )}
            <span className="flex-1" />
            {!rail && (
              <span className="font-mono text-xs text-subtle-foreground">Enter opens · Del removes a closed workspace</span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
