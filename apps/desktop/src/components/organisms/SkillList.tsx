import { useState } from "react";
import { RefreshCw, Search, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { SkillRow } from "@/components/molecules/SkillRow";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { EmptyState } from "@/components/atoms/EmptyState";
import { LoadingState } from "@/components/atoms/LoadingState";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  onSelect: (name: string) => void;
  onRefresh: () => void;
};

export function SkillList({ rows, status, onSelect, onRefresh }: Props) {
  const [filter, setFilter] = useState("");
  const q = filter.toLowerCase();
  const filtered = rows.filter((r) => r.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-1.5 px-3 pb-1 pt-2">
        <div className="flex flex-1 items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2 py-1 focus-ring">
          <Search className="size-2.5 shrink-0 text-subtle-foreground" />
          <input
            id="skills-filter"
            aria-label="Filter skills"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground"
          />
        </div>
        <button
          type="button"
          aria-label="Refresh skills"
          onClick={onRefresh}
          disabled={status === "loading"}
          className="shrink-0 rounded-md border border-border bg-muted/20 p-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn("size-2.5", status === "loading" && "animate-spin")} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2 pt-1.5">
        {status === "loading" ? (
          <LoadingState label="Loading skills…" />
        ) : status === "error" ? (
          <ConsoleCard>
            <div className="flex flex-col items-start gap-1.5 px-3 py-2">
              <p className="font-mono text-xs text-destructive">Couldn't load skills.</p>
              <button
                type="button"
                onClick={onRefresh}
                className="font-mono text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Retry
              </button>
            </div>
          </ConsoleCard>
        ) : filtered.length === 0 ? (
          filter ? (
            <EmptyState icon={Search} title="No matches." description="Try a different filter." />
          ) : (
            <EmptyState
              icon={Sparkles}
              title="No skills found."
              description="Add a SKILL.md under .claude/skills, or install a plugin."
              action={{ label: "Refresh", onClick: onRefresh }}
            />
          )
        ) : (
          <ConsoleCard>
            <div className="flex flex-col">
              {filtered.map((r) => <SkillRow key={r.name} skill={r} onSelect={onSelect} />)}
            </div>
          </ConsoleCard>
        )}
      </div>
    </div>
  );
}
