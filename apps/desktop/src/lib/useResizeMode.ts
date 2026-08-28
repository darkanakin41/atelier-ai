import { useState, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import type { StepResizeFn } from "@/store/workspaces";
import { isTypingTarget } from "@/lib/useGlobalShortcuts";

export function useResizeMode(
  activeId: string | null | undefined,
  activeSessionId: string | undefined,
  stepResize: StepResizeFn,
  onExit?: () => void,
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [resizeMode, setResizeMode] = useState(false);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  useEffect(() => {
    if (!resizeMode) return;
    const handler = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;
      if (e.key === "Escape") {
        setResizeMode(false);
        onExitRef.current?.();
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (!activeId || !activeSessionId) return;
      if (e.key === "h") {
        stepResize(activeId, activeSessionId, "horizontal", -1);
      } else if (e.key === "l") {
        stepResize(activeId, activeSessionId, "horizontal", 1);
      } else if (e.key === "k") {
        stepResize(activeId, activeSessionId, "vertical", -1);
      } else if (e.key === "j") {
        stepResize(activeId, activeSessionId, "vertical", 1);
      } else {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", handler, { capture: true });
    return () => window.removeEventListener("keydown", handler, { capture: true });
  }, [resizeMode, activeId, activeSessionId, stepResize]);

  useEffect(() => {
    setResizeMode(false);
  }, [activeId]);

  return [resizeMode, setResizeMode];
}
