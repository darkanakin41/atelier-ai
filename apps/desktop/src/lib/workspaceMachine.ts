export function canLaunchWorkspace(
  workspace: { remoteHost?: string; homeMachineId?: string | null },
  machineId: string | null,
): boolean {
  return !!workspace.remoteHost || !workspace.homeMachineId || workspace.homeMachineId === machineId;
}

// Single source of truth for "which paired machine (if any) is this workspace
// homed on" — used everywhere a home-machine name/online status is displayed,
// so the lookup and its edge cases (no id, unresolvable id) can't drift
// between call sites.
export function resolveHomeMachine<M extends { id: string }>(
  machines: M[],
  homeMachineId: string | null | undefined,
): M | undefined {
  if (!homeMachineId) return undefined;
  return machines.find((m) => m.id === homeMachineId);
}
