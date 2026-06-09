import { useId, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import type { LaunchOptions } from "@/lib/agents";

const ALIASES = ["opus", "sonnet", "haiku"] as const;
const DEFAULT = "__default__";
const CUSTOM = "__custom__";
const LABEL_CLASS = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

function selectValueFrom(model?: string): string {
  if (!model) return DEFAULT;
  return (ALIASES as readonly string[]).includes(model) ? model : CUSTOM;
}

export function LaunchControls({
  value,
  onChange,
}: {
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
      <div className="flex flex-col gap-2">
        <Label htmlFor={modelId} className={LABEL_CLASS}>
          Model
        </Label>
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
      </div>

      <ToggleRow
        id={planModeId}
        label="Plan mode"
        checked={!!value.planMode}
        onChange={(v) => onChange({ ...value, planMode: v })}
      />

      <div className="flex flex-col gap-2">
        <Label htmlFor={extraArgsId} className={LABEL_CLASS}>
          Extra arguments
        </Label>
        <Input
          id={extraArgsId}
          value={value.extraArgs ?? ""}
          onChange={(e) => onChange({ ...value, extraArgs: e.target.value })}
          placeholder="--append-system-prompt …"
          className="font-mono text-xs"
        />
      </div>
    </div>
  );
}
