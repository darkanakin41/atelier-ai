import type { MouseEvent } from "react";

// Radix's ContextMenu only opens on a real right-click / long-press. This lets
// a plain left-click on a visible "…" trigger open the same menu, by
// synthesizing the contextmenu event Radix listens for on the element the
// click landed on.
export function openContextMenuFromClick(e: MouseEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: rect.left,
      clientY: rect.bottom,
    }),
  );
}
