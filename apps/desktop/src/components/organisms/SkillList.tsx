import { useState } from "react";
import { Search } from "lucide-react";
import { SkillRow } from "@/components/molecules/SkillRow";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  onSelect: (name: string) => void;
};

export function SkillList({ rows, status, onSelect }: Props) {
  const [filter, setFilter] = useState("");
  const q = filter.toLowerCase();
  const filtered = rows.filter((r) => r.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="shrink-0 px-3 pb-1 pt-2">
        <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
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
      </div>
      <div className="flex-1 overflow-y-auto px-2 pt-1">
        {status === "loading" ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">
            {filter ? "No matches." : "No skills found."}
          </p>
        ) : (
          filtered.map((r) => <SkillRow key={r.name} skill={r} onSelect={onSelect} />)
        )}
      </div>
    </div>
  );
}
