import { useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { SkillRow } from "@/components/molecules/SkillRow";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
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
        <div className="flex flex-1 items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
          <Search className="size-2.5 shrink-0 text-muted-foreground/40" />
          <input
            id="skills-filter"
            aria-label="Filter skills"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/30"
          />
        </div>
        <button
          type="button"
          aria-label="Refresh skills"
          onClick={onRefresh}
          disabled={status === "loading"}
          className="shrink-0 rounded border border-border bg-muted/20 p-1 text-muted-foreground/60 hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn("size-2.5", status === "loading" && "animate-spin")} />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2 pt-1.5">
        <ConsoleCard>
          {status === "loading" ? (
            <p className="px-3 py-2 font-mono text-[10px] text-muted-foreground/30">Loading…</p>
          ) : status === "error" ? (
            <div className="flex flex-col items-start gap-1.5 px-3 py-2">
              <p className="font-mono text-[10px] text-destructive/70">Couldn't load skills.</p>
              <button
                type="button"
                onClick={onRefresh}
                className="font-mono text-[10px] text-muted-foreground/60 underline underline-offset-2 hover:text-foreground"
              >
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-2 font-mono text-[10px] text-muted-foreground/30">
              {filter ? "No matches." : "No skills found."}
            </p>
          ) : (
            <div className="flex flex-col">
              {filtered.map((r) => <SkillRow key={r.name} skill={r} onSelect={onSelect} />)}
            </div>
          )}
        </ConsoleCard>
      </div>
    </div>
  );
}
