export function ariaControlsWhenExpanded(collapsed: boolean, panelId: string | undefined) {
  return collapsed ? undefined : panelId;
}
