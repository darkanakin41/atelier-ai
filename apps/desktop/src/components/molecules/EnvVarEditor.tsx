import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { EnvRow } from "@/lib/envRows";

type Props = {
  rows: EnvRow[];
  onChange: (rows: EnvRow[]) => void;
};

export function EnvVarEditor({ rows, onChange }: Props) {
  return (
    <div className="flex flex-col gap-1.5">
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-1">
          <Input
            aria-label="Variable name"
            value={row.key}
            onChange={(e) => onChange(rows.map((r, ri) => (ri === i ? { ...r, key: e.target.value } : r)))}
            placeholder="KEY"
            className="h-6 flex-1 font-mono text-xs"
          />
          <Input
            aria-label="Variable value"
            value={row.value}
            onChange={(e) => onChange(rows.map((r, ri) => (ri === i ? { ...r, value: e.target.value } : r)))}
            placeholder="value"
            className="h-6 flex-1 font-mono text-xs"
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                icon={X}
                label="Remove variable"
                size="md"
                onClick={() => onChange(rows.filter((_, ri) => ri !== i))}
              />
            </TooltipTrigger>
            <TooltipContent>Remove variable</TooltipContent>
          </Tooltip>
        </div>
      ))}
      <Button size="xs" variant="ghost" onClick={() => onChange([...rows, { key: "", value: "" }])}>
        <Plus className="size-3" />
        Add variable
      </Button>
    </div>
  );
}
