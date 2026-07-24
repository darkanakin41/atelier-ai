import { useEffect } from "react";
import { useOverlayVisibility, subscribeOverlayObserver } from "@/store/overlayVisibility";

export function useAnyOverlayOpen(): boolean {
  useEffect(() => subscribeOverlayObserver(), []);
  return useOverlayVisibility((s) => s.anyOverlayOpen);
}
