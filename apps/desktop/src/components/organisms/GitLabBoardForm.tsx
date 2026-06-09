import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

type Scope = "project" | "group";

const ANY_STATE = "any";

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const fieldClass = "h-7 font-mono text-[10px]";
const triggerClass = "w-full font-mono text-[10px]";
const labelClass =
  "font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60";

export function GitLabBoardForm({ value, onChange }: Props) {
  const [scope, setScope] = useState<Scope>(value.groupId ? "group" : "project");

  const labels = Array.isArray(value.labels) ? (value.labels as string[]).join(", ") : "";

  function build(patch: Record<string, unknown>): void {
    const next: Record<string, unknown> = { ...value, ...patch };
    for (const key of Object.keys(next)) {
      const v = next[key];
      if (v === "" || v === undefined || (Array.isArray(v) && v.length === 0)) delete next[key];
    }
    onChange(next);
  }

  function setScopeId(nextScope: Scope, id: string): void {
    setScope(nextScope);
    const { projectId, groupId, ...rest } = value;
    void projectId;
    void groupId;
    onChange({ ...rest, ...(id ? { [nextScope === "project" ? "projectId" : "groupId"]: id } : {}) });
  }

  function setLabels(raw: string): void {
    const arr = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    build({ labels: arr });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-scope" className={labelClass}>
          Scope
        </Label>
        <Select value={scope} onValueChange={(v) => setScopeId(v as Scope, "")}>
          <SelectTrigger id="gitlab-scope" className={triggerClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="project">Project</SelectItem>
            <SelectItem value="group">Group</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {scope === "project" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="gitlab-project" className={labelClass}>
            Project ID
          </Label>
          <Input
            id="gitlab-project"
            type="text"
            value={str(value.projectId)}
            onChange={(e) => setScopeId("project", e.target.value)}
            placeholder="group/repo or numeric id"
            className={fieldClass}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <Label htmlFor="gitlab-group" className={labelClass}>
            Group ID
          </Label>
          <Input
            id="gitlab-group"
            type="text"
            value={str(value.groupId)}
            onChange={(e) => setScopeId("group", e.target.value)}
            placeholder="group path or numeric id"
            className={fieldClass}
          />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-state" className={labelClass}>
          State
        </Label>
        <Select
          value={str(value.state) || ANY_STATE}
          onValueChange={(v) => build({ state: v === ANY_STATE ? "" : v })}
        >
          <SelectTrigger id="gitlab-state" className={triggerClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY_STATE}>Any</SelectItem>
            <SelectItem value="opened">Opened</SelectItem>
            <SelectItem value="closed">Closed</SelectItem>
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-labels" className={labelClass}>
          Labels
        </Label>
        <Input
          id="gitlab-labels"
          type="text"
          value={labels}
          onChange={(e) => setLabels(e.target.value)}
          placeholder="bug, p1"
          className={fieldClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-milestone" className={labelClass}>
          Milestone
        </Label>
        <Input
          id="gitlab-milestone"
          type="text"
          value={str(value.milestone)}
          onChange={(e) => build({ milestone: e.target.value })}
          className={fieldClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-search" className={labelClass}>
          Search
        </Label>
        <Input
          id="gitlab-search"
          type="text"
          value={str(value.search)}
          onChange={(e) => build({ search: e.target.value })}
          className={fieldClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-assignee" className={labelClass}>
          Assignee
        </Label>
        <Input
          id="gitlab-assignee"
          type="text"
          value={str(value.assignee)}
          onChange={(e) => build({ assignee: e.target.value })}
          className={fieldClass}
        />
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="gitlab-ticket-number" className={labelClass}>
          Ticket Number
        </Label>
        <Input
          id="gitlab-ticket-number"
          type="text"
          value={str(value.ticketNumber)}
          onChange={(e) => build({ ticketNumber: e.target.value })}
          placeholder="39"
          className={fieldClass}
        />
      </div>
    </div>
  );
}
