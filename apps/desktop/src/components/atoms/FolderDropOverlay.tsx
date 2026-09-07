import { FolderX } from "lucide-react";

// Full-surface overlay shown over the Dashboard while a folder is being
// dragged over the window (#304) — mirrors PaneDropZone's pointer-events-none
// absolute-fill pattern for pane drops.
//
// The drop itself never resolves a real filesystem path under WebView2
// (#478/#411), so this reads as a "not supported yet" notice rather than a
// "drop here" affordance the drop can't honor.
export function FolderDropOverlay() {
  return (
    <div
      data-testid="folder-drop-overlay"
      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 border-2 border-dashed"
      style={{
        borderColor: "var(--muted-foreground)",
        background: "color-mix(in srgb, var(--muted-foreground) 10%, transparent)",
      }}
    >
      <FolderX className="size-5 text-muted-foreground" />
      <span className="text-sm font-medium text-muted-foreground">
        Drag-and-drop isn't supported yet — use “Open a folder” instead.
      </span>
    </div>
  );
}
