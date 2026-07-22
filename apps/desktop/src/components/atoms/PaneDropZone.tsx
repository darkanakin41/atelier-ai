import type { DropZone } from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

type Props = {
  zone: DropZone;
};

const EDGE_CLASS: Record<Exclude<DropZone, "center">, string> = {
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
};

// Renders inside the currently-hovered SessionPane during a drag, previewing
// exactly where the dragged pane will land: an edge strip for a split, or a
// full-pane fill for a center (swap) drop.
export function PaneDropZone({ zone }: Props) {
  if (zone === "center") {
    return (
      <div
        data-testid="pane-drop-zone"
        className="pointer-events-none absolute inset-0 z-20"
        style={{
          background: "color-mix(in srgb, var(--sky) 18%, transparent)",
          boxShadow: "inset 0 0 0 1px var(--sky)",
        }}
      />
    );
  }
  return (
    <div
      data-testid="pane-drop-zone"
      className={cn("pointer-events-none absolute z-20", EDGE_CLASS[zone])}
      style={{
        background: "color-mix(in srgb, var(--primary) 22%, transparent)",
        boxShadow: "inset 0 0 0 1px var(--primary)",
      }}
    />
  );
}
