import { Trash2 } from "lucide-react";
import { Chip } from "@/components/atoms/Chip";
import { IconButton } from "@/components/atoms/IconButton";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AGENTS, type AgentId } from "@/lib/agents";
import { installHint, syncCommand, versionRulesFor, type AgentVersionRule, type VersionRuleKind } from "@/lib/agentInstall";

const RULE_LABELS: Record<VersionRuleKind, string> = { latest: "Latest", stable: "Stable", pinned: "Pinned" };

type Props = {
  agentId: AgentId;
  rule: AgentVersionRule;
  changed: boolean;
  onRuleChange: (rule: AgentVersionRule) => void;
  onRemove: () => void;
};

function manualHint(agentId: AgentId) {
  const command = installHint(agentId, "posix").command;
  return command ? `Manual: ${command}` : "Manual install";
}

export function ProfileAgentRow({ agentId, rule, changed, onRuleChange, onRemove }: Props) {
  const { label } = AGENTS[agentId];
  const hasInstaller = syncCommand(agentId, "install", { kind: "latest" }, "posix") !== null;
  const command =
    syncCommand(agentId, "install", rule, "posix") ??
    (hasInstaller ? "Enter a version such as 2.1.40" : manualHint(agentId));

  function changeKind(kind: VersionRuleKind) {
    onRuleChange(kind === "pinned" ? { kind, version: rule.kind === "pinned" ? rule.version : "" } : { kind });
  }

  return (
    <tr className="border-b border-border last:border-b-0">
      <td className="px-4 py-2">
        <span className="inline-flex items-center gap-2 text-sm font-medium">
          {label}
          {changed && (
            <Chip tone="info" variant="outline" className="rounded-sm px-1.5 font-mono">
              changed
            </Chip>
          )}
        </span>
      </td>
      <td className="px-4 py-2">
        <div className="flex items-center gap-2">
          <Select value={rule.kind} onValueChange={(v) => changeKind(v as VersionRuleKind)}>
            <SelectTrigger size="sm" className="w-28" aria-label={`${label} version rule`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {versionRulesFor(agentId).map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {RULE_LABELS[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {rule.kind === "pinned" && (
            <Input
              name={`${agentId}-version`}
              aria-label={`${label} pinned version`}
              value={rule.version}
              placeholder="2.1.40"
              onChange={(e) => onRuleChange({ kind: "pinned", version: e.target.value })}
              className="h-7 w-28 font-mono text-xs"
            />
          )}
        </div>
      </td>
      <td className="max-w-0 px-4 py-2">
        <code className="block truncate font-mono text-xs text-subtle-foreground" title={command}>
          {command}
        </code>
      </td>
      <td className="w-10 px-2 py-2 text-right">
        <IconButton icon={Trash2} label={`Remove ${label}`} size="sm" onClick={onRemove} />
      </td>
    </tr>
  );
}
