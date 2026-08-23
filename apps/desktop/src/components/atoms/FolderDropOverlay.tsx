import { FolderInput } from "lucide-react";

// Full-surface overlay shown over the Dashboard while a folder is being
// dragged over the window (#304) — mirrors PaneDropZone's pointer-events-none
// absolute-fill pattern for pane drops.
export function FolderDropOverlay() {
  return (
    <div
      data-testid="folder-drop-overlay"
      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 border-2 border-dashed"
      style={{
        borderColor: "var(--primary)",
        background: "color-mix(in srgb, var(--primary) 10%, transparent)",
      }}
    >
      <FolderInput className="size-5" style={{ color: "var(--primary)" }} />
      <span className="font-mono text-sm font-medium" style={{ color: "var(--primary)" }}>
        Drop a folder to start an agent here.
      </span>
    </div>
  );
}
