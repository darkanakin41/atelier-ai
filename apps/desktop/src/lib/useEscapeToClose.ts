import { useEffect } from "react";

// Whether a Radix dismissable layer (dialog, alertdialog, menu, listbox,
// popover/select popper) is open above whatever's asking — Radix's own
// DismissableLayer already consumes an Escape press to dismiss itself, so
// without this guard the same keypress would fall through and also close
// whatever's behind it. Tooltips are deliberately excluded: they're also
// popper-positioned, but they open on hover/focus with no dwell (see
// TooltipProvider's delayDuration=0), so treating one as a blocking layer
// would eat the first Escape any time a button merely has a tooltip
// visible. Shared by useEscapeToClose and onFormEscape.
export function isDismissableLayerOpen(): boolean {
  if (document.querySelector('[role="alertdialog"], [role="dialog"], [role="menu"], [role="listbox"]')) return true;
  const poppers = document.querySelectorAll("[data-radix-popper-content-wrapper]");
  return Array.from(poppers).some((el) => !el.querySelector('[data-slot="tooltip-content"]'));
}

// Shared by SettingsScreen and ProjectScreen.
export function useEscapeToClose(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (isDismissableLayerOpen()) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
