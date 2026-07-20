import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { BoardLabelsField } from "@/components/molecules/BoardLabelsField";
import { BoardAssigneeField } from "@/components/molecules/BoardAssigneeField";
import { BoardTextField } from "@/components/molecules/BoardTextField";
import { buildJql } from "@/lib/jiraQuery";
import { str, buildQuery, boardLabelClass } from "@/lib/boardQuery";
import { useRawQueryToggle } from "@/lib/useRawQueryToggle";

const labelClass = boardLabelClass;

type Props = {
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
};

export function JiraBoardForm({ value, onChange }: Props) {
  const { mode: jqlMode, text: jqlText, toggle, setText: setJqlText } = useRawQueryToggle({
    value,
    onChange,
    queryKey: "jql",
    compose: (v) =>
      buildJql({
        project: str(v.project) || undefined,
        status: str(v.status) || undefined,
        assignee: str(v.assignee) || undefined,
        sprint: str(v.sprint) || undefined,
        labels: Array.isArray(v.labels) ? (v.labels as string[]) : undefined,
        ticketKey: str(v.ticketKey) || undefined,
      }),
  });

  function build(patch: Record<string, unknown>): void {
    onChange(buildQuery(value, patch));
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
            onChange={(e) => setJqlText(e.target.value)}
          />
        </div>
      ) : (
        <>
          <BoardTextField
            id="jira-project"
            label="Project"
            value={value.project}
            onChange={(project) => build({ project })}
            placeholder="e.g. FOO"
          />

          <BoardTextField
            id="jira-status"
            label="Status"
            value={value.status}
            onChange={(status) => build({ status })}
            placeholder="e.g. In Progress"
          />

          <BoardAssigneeField
            id="jira-assignee"
            value={value.assignee}
            onChange={(assignee) => build({ assignee })}
            placeholder="username or email"
          />

          <BoardTextField
            id="jira-sprint"
            label="Sprint"
            value={value.sprint}
            onChange={(sprint) => build({ sprint })}
            placeholder="e.g. Sprint 3"
          />

          <BoardLabelsField id="jira-labels" value={value.labels} onChange={(labels) => build({ labels })} />

          <BoardTextField
            id="jira-ticket-key"
            label="Ticket Key"
            value={value.ticketKey}
            onChange={(ticketKey) => build({ ticketKey })}
            placeholder="TRS-1234"
          />
        </>
      )}
    </div>
  );
}
