import { useRef, useState, useCallback } from "react";

// Tracks nested dragenter/dragleave pairs so a dragged item passing over a
// drop target's own children doesn't flicker the "dragging over" state off
// between the parent's dragleave and the child's dragenter — the depth
// counter only reports "not over" once every nested enter has been balanced
// by a leave. Shared by any drop target that shows an overlay while
// something is dragged over it (SessionPane's file-drop zone, the
// Dashboard's folder-drop overlay).
export function useDragOverlay() {
  const depth = useRef(0);
  const [active, setActive] = useState(false);

  const enter = useCallback(() => {
    depth.current += 1;
    setActive(true);
  }, []);

  const leave = useCallback(() => {
    depth.current -= 1;
    if (depth.current <= 0) {
      depth.current = 0;
      setActive(false);
    }
  }, []);

  const reset = useCallback(() => {
    depth.current = 0;
    setActive(false);
  }, []);

  return { active, enter, leave, reset };
}
