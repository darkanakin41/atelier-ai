import { useCallback, useRef } from "react";
import { RESIZE_HANDLE_WIDTH } from "@/lib/responsiveLayout";

const KEYBOARD_STEP = 16;

type Props = {
  label: string;
  // Pixel delta along the resize axis since the last move (positive = right/down).
  onResize: (delta: number) => void;
  // "horizontal" → side-by-side panes, drag left/right (col-resize).
  // "vertical" → stacked panes, drag up/down (row-resize).
  orientation?: "horizontal" | "vertical";
  // Current size and bounds of the pane being resized, exposed as aria-value*.
  value?: number;
  min?: number;
  max?: number;
};

export function ResizeHandle({ label, onResize, orientation = "horizontal", value, min, max }: Props) {
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;
  const vertical = orientation === "vertical";

  const decreaseKey = vertical ? "ArrowUp" : "ArrowLeft";
  const increaseKey = vertical ? "ArrowDown" : "ArrowRight";

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === decreaseKey) {
        e.preventDefault();
        onResizeRef.current(-KEYBOARD_STEP);
      } else if (e.key === increaseKey) {
        e.preventDefault();
        onResizeRef.current(KEYBOARD_STEP);
      }
    },
    [decreaseKey, increaseKey],
  );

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

  // Keyboard support requires a value/bounds to expose via aria-value*, so
  // callers that don't pass them (e.g. PaneTreeView's ratio-based splits,
  // which already have their own keyboard resize mode) keep today's
  // mouse-only, non-focusable behavior.
  const keyboardOperable = value !== undefined && min !== undefined && max !== undefined;

  return (
    // A `role="separator"` with a defined range (aria-value*) is a focusable
    // ARIA widget per spec — jsx-a11y's role list doesn't treat "separator"
    // as interactive, but the keyboard support above (arrow keys) is real.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className={`group shrink-0 flex items-stretch focus-ring ${
        vertical
          ? "cursor-row-resize w-full flex-col"
          : "cursor-col-resize h-full"
      }`}
      style={vertical ? { height: RESIZE_HANDLE_WIDTH } : { width: RESIZE_HANDLE_WIDTH }}
      role="separator"
      aria-label={label}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={keyboardOperable ? 0 : undefined}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      onMouseDown={handleMouseDown}
      onKeyDown={keyboardOperable ? handleKeyDown : undefined}
    >
      <div
        className={`bg-border/60 transition-colors group-hover:bg-primary/40 group-active:bg-primary/60 group-focus-visible:bg-primary/60 ${
          vertical ? "h-px w-full" : "w-px h-full"
        }`}
      />
    </div>
  );
}
