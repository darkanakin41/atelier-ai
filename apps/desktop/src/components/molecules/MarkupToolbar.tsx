import { ArrowUpRight, Eraser, Pen, Square, Undo2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { MarkupTool } from "@/lib/useMarkupEditor";

const TOOLS: { value: MarkupTool; label: string; icon: LucideIcon }[] = [
  { value: "rect", label: "Rectangle", icon: Square },
  { value: "arrow", label: "Arrow", icon: ArrowUpRight },
  { value: "freehand", label: "Freehand pen", icon: Pen },
];

type Props = {
  tool: MarkupTool;
  onToolChange: (tool: MarkupTool) => void;
  onUndo: () => void;
  onClear: () => void;
  hasShapes: boolean;
};

export function MarkupToolbar({ tool, onToolChange, onUndo, onClear, hasShapes }: Props) {
  return (
    <div role="group" aria-label="Markup tools" className="flex items-center gap-1">
      {TOOLS.map(({ value, label, icon: Icon }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant={value === tool ? "secondary" : "ghost"}
              aria-label={label}
              aria-pressed={value === tool}
              onClick={() => onToolChange(value)}
            >
              <Icon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}

      <div className="mx-1 h-4 w-px bg-border" />

      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Undo last mark" disabled={!hasShapes} onClick={onUndo}>
            <Undo2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Undo last mark</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear all marks" disabled={!hasShapes} onClick={onClear}>
            <Eraser />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Clear all marks</TooltipContent>
      </Tooltip>
    </div>
  );
}
