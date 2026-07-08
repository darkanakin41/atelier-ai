import { useId, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { FormRow } from "@/components/molecules/FormRow";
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
}: {
  agentId: AgentId;
  value: LaunchOptions;
  onChange: (next: LaunchOptions) => void;
}) {
  // Holds "Custom…" selected while value.model is still empty (before the user types).
  // Without this flag, clearing the model string would silently flip the select back to Default.
  const [customMode, setCustomMode] = useState(false);
  const sel =
    customMode || (value.model && !(ALIASES as readonly string[]).includes(value.model))
      ? CUSTOM
      : selectValueFrom(value.model);
  const baseId = useId();
  const modelId = `${baseId}-model`;
  const extraArgsId = `${baseId}-extra-args`;
  const planModeId = `${baseId}-plan-mode`;
  return (
    <div className="flex flex-col gap-4">
      <FormRow label="Model" htmlFor={modelId}>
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
          <SelectTrigger id={modelId} className="w-full">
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
            value={value.model ?? ""}
            onChange={(e) => onChange({ ...value, model: e.target.value })}
            placeholder="claude-opus-4-8"
            className="font-mono text-xs"
          />
        )}
      </FormRow>

      {AGENTS[agentId].capabilities.supportsPlanMode && (
        <ToggleRow
          id={planModeId}
          label="Plan mode"
          checked={!!value.planMode}
          onChange={(v) => onChange({ ...value, planMode: v })}
        />
      )}

      <FormRow label="Extra arguments" htmlFor={extraArgsId}>
        <Input
          id={extraArgsId}
          value={value.extraArgs ?? ""}
          onChange={(e) => onChange({ ...value, extraArgs: e.target.value })}
          placeholder="--append-system-prompt …"
          className="font-mono text-xs"
        />
      </FormRow>
    </div>
  );
}
