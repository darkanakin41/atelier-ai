import { useCallback, useRef } from "react";

type Props = {
  onResize: (delta: number) => void;
};

export function ResizeHandle({ onResize }: Props) {
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    let lastX = e.clientX;

    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;cursor:col-resize;z-index:9999;";
    document.body.appendChild(overlay);
    document.body.style.userSelect = "none";

    const onMouseMove = (ev: MouseEvent) => {
      onResizeRef.current(ev.clientX - lastX);
      lastX = ev.clientX;
    };

    const onMouseUp = () => {
      document.body.removeChild(overlay);
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }, []);

  return (
    <div
      className="w-1 shrink-0 cursor-col-resize bg-border transition-colors hover:bg-primary/40 active:bg-primary/60"
      onMouseDown={handleMouseDown}
    />
  );
}
