import { useCallback, useRef } from "react";

type Props = {
  // Pixel delta along the resize axis since the last move (positive = right/down).
  onResize: (delta: number) => void;
  // "horizontal" → side-by-side panes, drag left/right (col-resize).
  // "vertical" → stacked panes, drag up/down (row-resize).
  orientation?: "horizontal" | "vertical";
};

export function ResizeHandle({ onResize, orientation = "horizontal" }: Props) {
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const vertical = orientation === "vertical";

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      let last = vertical ? e.clientY : e.clientX;

      const overlay = document.createElement("div");
      overlay.style.cssText = `position:fixed;inset:0;cursor:${vertical ? "row-resize" : "col-resize"};z-index:9999;`;
      document.body.appendChild(overlay);
      document.body.style.userSelect = "none";

      const onMouseMove = (ev: MouseEvent) => {
        const pos = vertical ? ev.clientY : ev.clientX;
        onResizeRef.current(pos - last);
        last = pos;
      };

      const onMouseUp = () => {
        document.body.removeChild(overlay);
        document.body.style.userSelect = "";
        window.removeEventListener("mousemove", onMouseMove);
        window.removeEventListener("mouseup", onMouseUp);
      };

      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    },
    [vertical],
  );

  return (
    <div
      className={`shrink-0 bg-border transition-colors hover:bg-primary/40 active:bg-primary/60 ${
        vertical ? "h-1 w-full cursor-row-resize" : "h-full w-1 cursor-col-resize"
      }`}
      role="separator"
      aria-orientation={vertical ? "horizontal" : "vertical"}
      onMouseDown={handleMouseDown}
    />
  );
}
