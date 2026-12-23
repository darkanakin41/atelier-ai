import { useState } from "react";

/** Open state of an overlay that acts on a pane. Overlays render in a portal, so
 * they would outlast the pane on screen: once `paneShown` is false they close. */
export function useOverlayOpen(paneShown: boolean) {
  const [open, setOpen] = useState(false);
  if (open && !paneShown) setOpen(false);
  return [open && paneShown, setOpen] as const;
}
