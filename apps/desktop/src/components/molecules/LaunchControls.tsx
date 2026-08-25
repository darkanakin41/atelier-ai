import { useId, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { FormRow } from "@/components/molecules/FormRow";
import { Chip } from "@/components/atoms/Chip";
import { cn } from "@/lib/utils";
import { AGENTS, type AgentId, type LaunchOptions } from "@/lib/agents";

const ALIASES = ["opus", "sonnet", "haiku"] as const;
const DEFAULT = "__default__";
const CUSTOM = "__custom__";

function selectValueFrom(model?: string): string {
  if (!model) return DEFAULT;
  return (ALIASES as readonly string[]).includes(model) ? model : CUSTOM;
}

export function LaunchControls({
  agentId,
  value,
  onChange,
  inherited,
}: {
  agentId: AgentId;
  value: LaunchOptions;
  onChange: (next: LaunchOptions) => void;
  // The project's launch defaults, shown greyed out with a "From project"
  // tag for any field this workspace hasn't overridden. Editing such a field
  // writes an explicit override into `value`.
  inherited?: LaunchOptions;
}) {
  // Holds "Custom…" selected while value.model is still empty (before the user types).
  // Without this flag, clearing the model string would silently flip the select back to Default.
  const [customMode, setCustomMode] = useState(false);
  const modelInherited = value.model === undefined && inherited?.model !== undefined;
  const planModeInherited = value.planMode === undefined && inherited?.planMode !== undefined;
  const extraArgsInherited = value.extraArgs === undefined && inherited?.extraArgs !== undefined;
  const effectiveModel = value.model ?? inherited?.model;
  const sel =
    customMode || (effectiveModel && !(ALIASES as readonly string[]).includes(effectiveModel))
      ? CUSTOM
      : selectValueFrom(effectiveModel);
  const baseId = useId();
  const modelId = `${baseId}-model`;
  const extraArgsId = `${baseId}-extra-args`;
  const planModeId = `${baseId}-plan-mode`;
  return (
    <div className="flex flex-col gap-4">
      <FormRow label="Model" htmlFor={modelId}>
        {modelInherited && <Chip tone="info">From project</Chip>}
        <Select
          value={sel}
          onValueChange={(v) => {
            if (v === CUSTOM) {
              setCustomMode(true);
              return;
            }
            setCustomMode(false);
            onChange({ ...value, model: v === DEFAULT ? undefined : v });
          }}
        >
          <SelectTrigger id={modelId} className={cn("w-full", modelInherited && "text-muted-foreground")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT}>Default</SelectItem>
            <SelectItem value="opus">Opus</SelectItem>
            <SelectItem value="sonnet">Sonnet</SelectItem>
            <SelectItem value="haiku">Haiku</SelectItem>
            <SelectItem value={CUSTOM}>Custom…</SelectItem>
          </SelectContent>
        </Select>
        {sel === CUSTOM && (
          <Input
            aria-label="Custom model ID"
            value={value.model ?? effectiveModel ?? ""}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            placeholder="claude-opus-4-8"
            className={cn("font-mono text-xs", modelInherited && "text-muted-foreground")}
          />
        )}
      </FormRow>

      {AGENTS[agentId].capabilities.supportsPlanMode && (
        <div className="flex flex-col gap-1">
          <ToggleRow
            id={planModeId}
            label="Plan mode"
            checked={value.planMode ?? inherited?.planMode ?? false}
            onChange={(v) => onChange({ ...value, planMode: v })}
          />
          {planModeInherited && <Chip tone="info">From project</Chip>}
        </div>
      )}

      <FormRow label="Extra arguments" htmlFor={extraArgsId}>
        {extraArgsInherited && <Chip tone="info">From project</Chip>}
        <Input
          id={extraArgsId}
          value={value.extraArgs ?? inherited?.extraArgs ?? ""}
          onChange={(e) => onChange({ ...value, extraArgs: e.target.value })}
          placeholder="--append-system-prompt …"
          className={cn("font-mono text-xs", extraArgsInherited && "text-muted-foreground")}
        />
      </FormRow>
    </div>
  );
}
