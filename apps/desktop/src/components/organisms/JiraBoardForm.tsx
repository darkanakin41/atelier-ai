import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { buildJql } from "@/lib/jiraQuery";

const fieldClass = "h-7 font-mono text-[10px]";
const labelClass = "font-mono text-[9px] uppercase tracking-[0.15em] text-muted-foreground/60";

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function JiraBoardForm({ value, onChange }: Props) {
  const [jqlMode, setJqlMode] = useState(typeof value.jql === "string");
  const [jqlText, setJqlText] = useState(str(value.jql));

  function build(patch: Record<string, unknown>): void {
    const next = { ...value, ...patch };
    for (const key of Object.keys(next)) {
      const v = next[key];
      if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) {
        delete next[key];
      }
    }
    onChange(next);
  }

  function setLabels(raw: string): void {
    const arr = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    build({ labels: arr });
  }

  function toggle(enabled: boolean): void {
    if (enabled) {
      const composed = buildJql({
        project: str(value.project) || undefined,
        status: str(value.status) || undefined,
        assignee: str(value.assignee) || undefined,
        sprint: str(value.sprint) || undefined,
        labels: Array.isArray(value.labels) ? (value.labels as string[]) : undefined,
        ticketKey: str(value.ticketKey) || undefined,
      });
      setJqlText(composed);
      setJqlMode(true);
      onChange({ jql: composed });
    } else {
      const { jql: _, ...rest } = value;
      setJqlMode(false);
      onChange(rest);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Switch id="jira-jql-mode" checked={jqlMode} onCheckedChange={toggle} />
        <Label htmlFor="jira-jql-mode" className={labelClass}>
          JQL mode
        </Label>
      </div>

      {jqlMode ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="jira-jql" className={labelClass}>
            JQL
          </Label>
          <Textarea
            id="jira-jql"
            rows={4}
            className={`font-mono text-[10px] resize-none`}
            value={jqlText}
            onChange={(e) => {
              setJqlText(e.target.value);
              onChange({ jql: e.target.value });
            }}
          />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-project" className={labelClass}>
              Project
            </Label>
            <Input
              id="jira-project"
              className={fieldClass}
              placeholder="e.g. FOO"
              value={str(value.project)}
              onChange={(e) => build({ project: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-status" className={labelClass}>
              Status
            </Label>
            <Input
              id="jira-status"
              className={fieldClass}
              placeholder="e.g. In Progress"
              value={str(value.status)}
              onChange={(e) => build({ status: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-assignee" className={labelClass}>
              Assignee
            </Label>
            <Input
              id="jira-assignee"
              className={fieldClass}
              placeholder="username or email"
              value={str(value.assignee)}
              onChange={(e) => build({ assignee: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-sprint" className={labelClass}>
              Sprint
            </Label>
            <Input
              id="jira-sprint"
              className={fieldClass}
              placeholder="e.g. Sprint 3"
              value={str(value.sprint)}
              onChange={(e) => build({ sprint: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-labels" className={labelClass}>
              Labels
            </Label>
            <Input
              id="jira-labels"
              className={fieldClass}
              placeholder="bug, p1"
              value={Array.isArray(value.labels) ? (value.labels as string[]).join(", ") : ""}
              onChange={(e) => setLabels(e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor="jira-ticket-key" className={labelClass}>
              Ticket Key
            </Label>
            <Input
              id="jira-ticket-key"
              className={fieldClass}
              placeholder="TRS-1234"
              value={str(value.ticketKey)}
              onChange={(e) => build({ ticketKey: e.target.value })}
            />
          </div>
        </>
      )}
    </div>
  );
}
