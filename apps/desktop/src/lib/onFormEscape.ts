import type { KeyboardEvent } from "react";
import { isDismissableLayerOpen } from "@/lib/useEscapeToClose";

// Shared Escape-to-cancel handler for inline create forms (Dashboard's
// new-project form, ProjectScreen's new-workspace form, #352) — meant for the
// form container's own onKeyDown, closing it the same way its toggle/Cancel
// action does. Both forms are opened by a button outside the form itself, so
// they also autoFocus their first field to put focus inside the form on
// open — otherwise an Escape pressed right away would never reach this
// handler. Skips closing when a Radix dismissable layer (e.g. ProjectScreen's
// folder Select) is open above the form — the same guard useEscapeToClose
// uses — so dismissing a nested dropdown doesn't also tear down the form
// behind it. stopPropagation keeps the keypress from also reaching a
// page-level Escape handler (e.g. ProjectScreen's own useEscapeToClose) that
// would otherwise close more than just this form.
export function onFormEscape(close: () => void) {
  return (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    if (isDismissableLayerOpen()) return;
    e.stopPropagation();
    close();
  };
}
