import { useCallback } from "react";
import { useSettings, type LayoutSettings } from "@/store/settings";

type RecordField =
  | "panelCollapsedByWorkspace"
  | "panelActiveTabByWorkspace"
  | "panelActiveRootByWorkspace"
  | "gitPanelSectionsCollapsedByWorkspace";

// Shared by App.tsx (panelCollapsed) and WorkspacePanel.tsx (activeTab) — both
// need a layout field scoped per workspace id rather than global, backed by
// one of LayoutSettings' `Record<string, T>` maps (#274). Mirrors useState's
// [value, setValue] shape, including accepting either a plain value or a
// functional updater, so call sites read the same as a local useState would.
export function useWorkspaceScopedLayoutField<V>(
  field: RecordField,
  workspaceId: string | undefined,
  defaultValue: V,
): [V, (updater: V | ((prev: V) => V)) => void] {
  const record = useSettings((s) => s.layout[field]) as unknown as Record<string, V>;
  const updateLayout = useSettings((s) => s.updateLayout);
  const value = workspaceId ? (record[workspaceId] ?? defaultValue) : defaultValue;

  const setValue = useCallback(
    (updater: V | ((prev: V) => V)) => {
      if (!workspaceId) return;
      const current = useSettings.getState().layout[field] as unknown as Record<string, V>;
      const prev = current[workspaceId] ?? defaultValue;
      const next = typeof updater === "function" ? (updater as (p: V) => V)(prev) : updater;
      void updateLayout({ [field]: { ...current, [workspaceId]: next } } as Partial<LayoutSettings>);
    },
    [field, workspaceId, defaultValue, updateLayout],
  );

  return [value, setValue];
}
