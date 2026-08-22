import { useEffect } from "react";

// Shared by SettingsScreen and ProjectScreen. Skips closing when a Radix
// dismissable layer (dialog, alertdialog, menu, listbox, popover/select
// popper) is open above the screen — Radix's own DismissableLayer already
// consumes that Escape press to dismiss itself, so without this guard the
// same keypress falls through to this handler and closes the whole screen
// underneath it too. Tooltips are deliberately excluded: they're also
// popper-positioned, but they open on hover/focus with no dwell (see
// TooltipProvider's delayDuration=0), so treating one as a blocking layer
// would eat the first Escape any time a button merely has a tooltip visible.
export function useEscapeToClose(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.querySelector('[role="alertdialog"], [role="dialog"], [role="menu"], [role="listbox"]')) return;
      const poppers = document.querySelectorAll("[data-radix-popper-content-wrapper]");
      const hasNonTooltipPopper = Array.from(poppers).some((el) => !el.querySelector('[data-slot="tooltip-content"]'));
      if (hasNonTooltipPopper) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
