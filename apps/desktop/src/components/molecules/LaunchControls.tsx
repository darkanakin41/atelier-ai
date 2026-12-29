import { useId, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { FormRow } from "@/components/molecules/FormRow";
import { Chip } from "@/components/atoms/Chip";
import { cn } from "@/lib/utils";
import { AGENTS, MODEL_ALIASES, MODEL_ALIAS_LABELS, type AgentId, type LaunchOptions } from "@/lib/agents";
import { resolveInheritedLaunchDefaults } from "@/lib/resolveInheritedConfig";
import { useSettings } from "@/store/settings";

const ALIASES = MODEL_ALIASES;
const DEFAULT = "__default__";
const NONE = "__none__";
const CUSTOM = "__custom__";

// Distinguishing DEFAULT (undefined, "unset, inherit") from NONE ("", explicit
// "no model") here is what lets the two stay reversible from each other
// regardless of what any ancestor tier currently provides (#507).
function selectValueFrom(model?: string): string {
  if (model === undefined) return DEFAULT;
  if (model === "") return NONE;
  return (ALIASES as readonly string[]).includes(model) ? model : CUSTOM;
}

type InheritedSource = "project" | "global";

const SOURCE_LABEL: Record<InheritedSource, string> = {
  project: "From project",
  global: "From global defaults",
};

// Which tier resolveInheritedLaunchDefaults' cascade actually pulled this
// field's effective value from, so the UI can label it instead of just
// greying it out.
function inheritedSource<K extends keyof LaunchOptions>(
  value: LaunchOptions,
  inheritedProject: LaunchOptions | undefined,
  inheritedGlobal: LaunchOptions | undefined,
  key: K,
): InheritedSource | undefined {
  if (value[key] !== undefined) return undefined;
  if (inheritedProject?.[key] !== undefined) return "project";
  if (inheritedGlobal?.[key] !== undefined) return "global";
  return undefined;
}

export function LaunchControls({
  agentId,
  value,
  onChange,
  inheritedProject,
  inheritedGlobal,
}: {
  agentId: AgentId;
  value: LaunchOptions;
  onChange: (next: LaunchOptions) => void;
  // The project's launch defaults, shown greyed out with a "From project"
  // tag for any field this workspace hasn't overridden. Editing such a field
  // writes an explicit override into `value`.
  inheritedProject?: LaunchOptions;
  // The global default launch options (Settings > Default launch options),
  // shown as "From global defaults" for any field neither this level nor
  // the project overrides.
  inheritedGlobal?: LaunchOptions;
}) {
  // Holds "Custom…" selected while value.model is still empty (before the user types).
  // Without this flag, clearing the model string would silently flip the select back to Default.
  const [customMode, setCustomMode] = useState(false);
  const modelSource = inheritedSource(value, inheritedProject, inheritedGlobal, "model");
  const chatSessions = useSettings((s) => s.chatSessions);
  const chatSource = inheritedSource(value, inheritedProject, inheritedGlobal, "chat");
  const planModeSource = inheritedSource(value, inheritedProject, inheritedGlobal, "planMode");
  const extraArgsSource = inheritedSource(value, inheritedProject, inheritedGlobal, "extraArgs");
  // Same cascade inheritedSource resolves per-field — resolving it once here
  // keeps the rendered value and the badge from ever disagreeing.
  const effective = resolveInheritedLaunchDefaults(inheritedGlobal, inheritedProject, value);
  const effectiveModel = effective.model;
  const sel =
    customMode || (effectiveModel && !(ALIASES as readonly string[]).includes(effectiveModel))
      ? CUSTOM
      : selectValueFrom(effectiveModel);
  const baseId = useId();
  const modelId = `${baseId}-model`;
  const extraArgsId = `${baseId}-extra-args`;
  const planModeId = `${baseId}-plan-mode`;
  const chatId = `${baseId}-chat`;
  return (
    <div className="flex flex-col gap-4">
      <FormRow label="Model" htmlFor={modelId}>
        {modelSource && <Chip tone="info">{SOURCE_LABEL[modelSource]}</Chip>}
        <Select
          value={sel}
          onValueChange={(v) => {
            if (v === CUSTOM) {
              setCustomMode(true);
              return;
            }
            setCustomMode(false);
            // "" is a defined override (resolveLaunchOptions' `??` doesn't fall
            // through to it) that buildLaunchArgs trims to no `--model` flag, so
            // NONE reaches the cascade as an explicit "no model" distinct from
            // DEFAULT's true "unset, inherit" (#507).
            onChange({ ...value, model: v === DEFAULT ? undefined : v === NONE ? "" : v });
          }}
        >
          <SelectTrigger id={modelId} className={cn("w-full", modelSource && "text-muted-foreground")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT}>Default</SelectItem>
            <SelectItem value={NONE}>No model</SelectItem>
            {MODEL_ALIASES.map((alias) => (
              <SelectItem key={alias} value={alias}>
                {MODEL_ALIAS_LABELS[alias]}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM}>Custom…</SelectItem>
          </SelectContent>
        </Select>
        {sel === CUSTOM && (
          <Input
            aria-label="Custom model ID"
            value={effectiveModel ?? ""}
            // Clearing this field must stay "unset, inherit" (undefined), not the
            // NONE sentinel — customMode keeps the select on Custom… regardless.
            onChange={(e) => onChange({ ...value, model: e.target.value || undefined })}
            placeholder="claude-opus-4-8"
            className={cn("font-mono text-xs", modelSource && "text-muted-foreground")}
          />
        )}
      </FormRow>

      {AGENTS[agentId].capabilities.supportsPlanMode && (
        <div className="flex flex-col gap-1">
          <ToggleRow
            id={planModeId}
            label="Plan mode"
            checked={effective.planMode ?? false}
            onChange={(v) => onChange({ ...value, planMode: v })}
          />
          {planModeSource && <Chip tone="info">{SOURCE_LABEL[planModeSource]}</Chip>}
        </div>
      )}

      {chatSessions && AGENTS[agentId].capabilities.chat && (
        <div className="flex flex-col gap-1">
          <ToggleRow
            id={chatId}
            label="Chat"
            helper={AGENTS[agentId].capabilities.chat === "local" ? "On this machine only. Over SSH, the session opens in a terminal." : undefined}
            checked={effective.chat ?? false}
            onChange={(v) => onChange({ ...value, chat: v })}
          />
          {chatSource && <Chip tone="info">{SOURCE_LABEL[chatSource]}</Chip>}
        </div>
      )}

      <FormRow label="Extra arguments" htmlFor={extraArgsId}>
        {extraArgsSource && <Chip tone="info">{SOURCE_LABEL[extraArgsSource]}</Chip>}
        <Input
          id={extraArgsId}
          value={effective.extraArgs ?? ""}
          onChange={(e) => onChange({ ...value, extraArgs: e.target.value })}
          placeholder="--append-system-prompt …"
          className={cn("font-mono text-xs", extraArgsSource && "text-muted-foreground")}
        />
      </FormRow>
    </div>
  );
}
