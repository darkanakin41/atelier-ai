import { ArrowUpRight, Eraser, MapPin, Pen, Redo2, Square, Type, Undo2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { MARKUP_COLORS, MARKUP_STROKE_WIDTHS, type MarkupColor, type MarkupStrokeWidth } from "@/lib/markupShapes";
import type { MarkupTool } from "@/lib/useMarkupEditor";

const TOOLS: { value: MarkupTool; label: string; icon: LucideIcon }[] = [
  { value: "rect", label: "Rectangle", icon: Square },
  { value: "arrow", label: "Arrow", icon: ArrowUpRight },
  { value: "freehand", label: "Freehand pen", icon: Pen },
  { value: "pin", label: "Numbered pin", icon: MapPin },
  { value: "text", label: "Text", icon: Type },
];

const COLORS: { value: MarkupColor; label: string }[] = [
  { value: "orange", label: "Orange" },
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
];

const WIDTH_LABELS: Record<MarkupStrokeWidth, string> = { 2: "Thin stroke", 5: "Thick stroke" };
const WIDTHS = MARKUP_STROKE_WIDTHS.map((value) => ({ value, label: WIDTH_LABELS[value] }));

type Props = {
  tool: MarkupTool;
  onToolChange: (tool: MarkupTool) => void;
  color: MarkupColor;
  onColorChange: (color: MarkupColor) => void;
  strokeWidth: MarkupStrokeWidth;
  onStrokeWidthChange: (width: MarkupStrokeWidth) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  canUndo: boolean;
  canRedo: boolean;
};

export function MarkupToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  strokeWidth,
  onStrokeWidthChange,
  onUndo,
  onRedo,
  onClear,
  canUndo,
  canRedo,
}: Props) {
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

      {COLORS.map(({ value, label }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant={value === color ? "secondary" : "ghost"}
              aria-label={label}
              aria-pressed={value === color}
              onClick={() => onColorChange(value)}
            >
              <span className="block h-3.5 w-3.5 rounded-full" style={{ backgroundColor: MARKUP_COLORS[value] }} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}

      <div className="mx-1 h-4 w-px bg-border" />

      {WIDTHS.map(({ value, label }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant={value === strokeWidth ? "secondary" : "ghost"}
              aria-label={label}
              aria-pressed={value === strokeWidth}
              onClick={() => onStrokeWidthChange(value)}
            >
              <span className="block w-3.5 rounded-full bg-current" style={{ height: value }} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{label}</TooltipContent>
        </Tooltip>
      ))}

      <div className="mx-1 h-4 w-px bg-border" />

      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Undo last mark" disabled={!canUndo} onClick={onUndo}>
            <Undo2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Undo last mark</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Redo last mark" disabled={!canRedo} onClick={onRedo}>
            <Redo2 />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Redo last mark</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Clear all marks" disabled={!canUndo} onClick={onClear}>
            <Eraser />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Clear all marks</TooltipContent>
      </Tooltip>
    </div>
  );
}
