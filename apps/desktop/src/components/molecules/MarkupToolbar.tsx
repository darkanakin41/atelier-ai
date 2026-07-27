import { ArrowUpRight, Eraser, Pen, Square, Undo2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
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
        <Button
          key={value}
          type="button"
          size="icon-sm"
          variant={value === tool ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={value === tool}
          title={label}
          onClick={() => onToolChange(value)}
        >
          <Icon />
        </Button>
      ))}

      <div className="mx-1 h-4 w-px bg-border" />

      <Button type="button" size="icon-sm" variant="ghost" aria-label="Undo last mark" title="Undo last mark" disabled={!hasShapes} onClick={onUndo}>
        <Undo2 />
      </Button>
      <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear all marks" title="Clear all marks" disabled={!hasShapes} onClick={onClear}>
        <Eraser />
      </Button>
    </div>
  );
}
