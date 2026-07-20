import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { BoardLabelsField } from "@/components/molecules/BoardLabelsField";
import { BoardAssigneeField } from "@/components/molecules/BoardAssigneeField";
import { BoardTextField } from "@/components/molecules/BoardTextField";
import { buildGitHubSearch } from "@/lib/githubQuery";
import { str, buildQuery, boardFieldClass, boardLabelClass } from "@/lib/boardQuery";
import { useRawQueryToggle } from "@/lib/useRawQueryToggle";

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

type Scope = "repo" | "org";

const fieldClass = boardFieldClass;
const triggerClass = "w-full font-mono text-[10px]";
const labelClass = boardLabelClass;

export function GitHubBoardForm({ value, onChange }: Props) {
  const [scope, setScope] = useState<Scope>(value.org ? "org" : "repo");
  const {
    mode: searchMode,
    text: searchText,
    toggle: toggleSearch,
    setText: setSearchText,
    reset: resetSearch,
  } = useRawQueryToggle({
    value,
    onChange,
    queryKey: "search",
    preserveKeys: ["org"],
    compose: (v) =>
      buildGitHubSearch({
        org: str(v.org) || undefined,
        state: (str(v.state) || undefined) as "open" | "closed" | "all" | undefined,
        labels: Array.isArray(v.labels) ? (v.labels as string[]) : undefined,
        milestone: str(v.milestone) || undefined,
        assignee: str(v.assignee) || undefined,
      }),
  });

  const mode: "repo" | "org-guided" | "org-search" =
    scope === "repo" ? "repo" : searchMode ? "org-search" : "org-guided";

  function build(patch: Record<string, unknown>): void {
    onChange(buildQuery(value, patch));
  }

  function setScopeField(dropKeys: string[], patch: Record<string, unknown>): void {
    const rest = { ...value };
    for (const key of dropKeys) delete rest[key];
    onChange(buildQuery(rest, patch));
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="github-scope" className={labelClass}>
          Scope
        </Label>
        <Select
          value={scope}
          onValueChange={(v) => {
            const nextScope = v as Scope;
            setScope(nextScope);
            if (nextScope === "repo") resetSearch();
            setScopeField(nextScope === "org" ? ["owner", "repo"] : ["org", "search"], {});
          }}
        >
          <SelectTrigger id="github-scope" className={triggerClass}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="repo">Repo</SelectItem>
            <SelectItem value="org">Org</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {mode === "repo" && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="github-owner" className={labelClass}>
              Owner
            </Label>
            <Input
              id="github-owner"
              type="text"
              value={str(value.owner)}
              onChange={(e) => setScopeField(["org", "search"], { owner: e.target.value })}
              placeholder="acme"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="github-repo" className={labelClass}>
              Repo
            </Label>
            <Input
              id="github-repo"
              type="text"
              value={str(value.repo)}
              onChange={(e) => setScopeField(["org", "search"], { repo: e.target.value })}
              placeholder="widgets"
              className={fieldClass}
            />
          </div>
          <BoardTextField
            id="github-ticket-number"
            label="Ticket Number"
            value={value.ticketNumber}
            onChange={(ticketNumber) => build({ ticketNumber })}
            placeholder="42"
          />
        </>
      )}

      {scope === "org" && (
        <div className="flex items-center gap-2">
          <Switch id="github-search-mode" checked={searchMode} onCheckedChange={toggleSearch} />
          <Label htmlFor="github-search-mode" className={labelClass}>
            Raw search
          </Label>
        </div>
      )}

      {mode === "org-search" ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="github-search" className={labelClass}>
            Search
          </Label>
          <Textarea
            id="github-search"
            rows={4}
            className="font-mono text-[10px] resize-none"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
      ) : (
        <>
          {mode === "org-guided" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor="github-org" className={labelClass}>
                Org
              </Label>
              <Input
                id="github-org"
                type="text"
                value={str(value.org)}
                onChange={(e) => setScopeField(["owner", "repo"], { org: e.target.value })}
                placeholder="acme"
                className={fieldClass}
              />
            </div>
          )}

          <div className="flex flex-col gap-1">
            <Label htmlFor="github-state" className={labelClass}>
              State
            </Label>
            <Select
              value={str(value.state) || "all"}
              onValueChange={(v) => build({ state: v === "all" ? "" : v })}
            >
              <SelectTrigger id="github-state" className={triggerClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Any</SelectItem>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="closed">Closed</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <BoardLabelsField id="github-labels" value={value.labels} onChange={(labels) => build({ labels })} />

          <BoardTextField
            id="github-milestone"
            label="Milestone"
            value={value.milestone}
            onChange={(milestone) => build({ milestone })}
          />

          <BoardAssigneeField id="github-assignee" value={value.assignee} onChange={(assignee) => build({ assignee })} />
        </>
      )}
    </div>
  );
}
