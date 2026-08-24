import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Play, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IconButton } from "@/components/atoms/IconButton";
import { CommandField } from "@/components/molecules/CommandField";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { readAtelierConfig } from "@/lib/atelierConfig";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  workspaceId: string;
  folder: string;
  onRun: (label: string, command: string) => void;
};

type EnvRow = { key: string; value: string };

function rowsFromEnv(env: Record<string, string> | undefined): EnvRow[] {
  return Object.entries(env ?? {}).map(([key, value]) => ({ key, value }));
}

function envFromRows(rows: EnvRow[]): Record<string, string> {
  return Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
}

export function WorkspaceConfigPanel({ workspaceId, folder, onRun }: Props) {
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId));
  const updateConfig = useWorkspaces((s) => s.updateConfig);
  const envEditRequest = useWorkspaces((s) => s.envEditRequest[workspaceId] ?? 0);

  const panelId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [setupDraft, setSetupDraft] = useState("");
  const [runDraft, setRunDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // One-time migration from the legacy `.atelier/config.json` file into the
  // workspace store — see Workspace.configMigrated.
  const migrated = workspace?.configMigrated;
  useEffect(() => {
    if (migrated) return;
    let cancelled = false;
    readAtelierConfig(folder).then((legacy) => {
      if (cancelled) return;
      const current = useWorkspaces.getState().workspaces.find((w) => w.id === workspaceId);
      void updateConfig(workspaceId, { env: current?.env, setup: legacy.setup, run: legacy.run });
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, folder, migrated, updateConfig]);

  const openEdit = useCallback(() => {
    if (!workspace) return;
    setEnvRows(rowsFromEnv(workspace.env));
    setSetupDraft(workspace.setup ?? "");
    setRunDraft(workspace.run ?? "");
    setSaveError(null);
    setEditing(true);
  }, [workspace]);

  // Lets the workspace context menu's "Environment…" item point at this panel
  // instead of a second dialog (#334) — bumping envEditRequest expands the
  // panel and drops it straight into edit mode.
  const envEditRequestRef = useRef({ workspaceId, value: envEditRequest });
  useEffect(() => {
    const prev = envEditRequestRef.current;
    if (prev.workspaceId === workspaceId && envEditRequest !== prev.value) {
      setCollapsed(false);
      openEdit();
    }
    envEditRequestRef.current = { workspaceId, value: envEditRequest };
  }, [workspaceId, envEditRequest, openEdit]);

  if (!workspace) return null;

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      await updateConfig(workspaceId, {
        env: envFromRows(envRows),
        setup: setupDraft.trim() || undefined,
        run: runDraft.trim() || undefined,
      });
      setEditing(false);
    } catch {
      setSaveError("Failed to save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setSaveError(null);
    setEditing(false);
  };

  const runnable = [
    { label: "Setup", command: workspace.setup },
    { label: "Run", command: workspace.run },
  ].filter((entry): entry is { label: string; command: string } => !!entry.command);

  const envEntries = Object.entries(workspace.env ?? {});

  return (
    <ConsoleCard>
      <ConsoleCardHeader
        label="Workspace config"
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        panelId={panelId}
      />

      {!collapsed && (
        <div id={panelId}>
          {editing ? (
            <div className="flex flex-col gap-2 border-t border-border/60 px-3 py-2">
              <div className="flex flex-col gap-1.5">
                <Eyebrow size="md" tone="console">
                  Environment variables
                </Eyebrow>
                {envRows.map((row, i) => (
                  <div key={i} className="flex items-center gap-1">
                    <Input
                      aria-label="Variable name"
                      value={row.key}
                      onChange={(e) =>
                        setEnvRows((rows) => rows.map((r, ri) => (ri === i ? { ...r, key: e.target.value } : r)))
                      }
                      placeholder="KEY"
                      className="h-6 flex-1 font-mono text-xs"
                    />
                    <Input
                      aria-label="Variable value"
                      value={row.value}
                      onChange={(e) =>
                        setEnvRows((rows) => rows.map((r, ri) => (ri === i ? { ...r, value: e.target.value } : r)))
                      }
                      placeholder="value"
                      className="h-6 flex-1 font-mono text-xs"
                    />
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <IconButton
                          icon={X}
                          label="Remove variable"
                          size="md"
                          onClick={() => setEnvRows((rows) => rows.filter((_, ri) => ri !== i))}
                        />
                      </TooltipTrigger>
                      <TooltipContent>Remove variable</TooltipContent>
                    </Tooltip>
                  </div>
                ))}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setEnvRows((rows) => [...rows, { key: "", value: "" }])}
                >
                  <Plus className="size-3" />
                  Add variable
                </Button>
              </div>

              <CommandField
                id="atelier-setup-command"
                label="Setup command"
                value={setupDraft}
                onChange={setSetupDraft}
                placeholder="npm install"
              />
              <CommandField
                id="atelier-run-command"
                label="Run command"
                value={runDraft}
                onChange={setRunDraft}
                placeholder="npm run dev"
              />
              {saveError && (
                <p className="font-mono text-micro text-destructive">{saveError}</p>
              )}
              <div className="flex gap-1.5">
                <Button size="xs" onClick={() => void handleSave()} disabled={saving}>
                  Save
                </Button>
                <Button size="xs" variant="ghost" onClick={handleCancel} disabled={saving}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col">
              {envEntries.length > 0 && (
                <div className={cn("flex flex-col gap-0.5 px-3 py-2", CONSOLE_ROW_DIVIDER)}>
                  {envEntries.map(([key, value]) => (
                    <p
                      key={key}
                      className="truncate font-mono text-micro text-muted-foreground"
                      title={`${key}=${value}`}
                    >
                      {key}=<span className="text-subtle-foreground">{value}</span>
                    </p>
                  ))}
                </div>
              )}
              {runnable.length === 0 ? (
                <p className={cn("px-3 py-2 font-mono text-micro text-subtle-foreground", CONSOLE_ROW_DIVIDER)}>
                  No run command configured.
                </p>
              ) : (
                <ul className={cn("flex flex-col", CONSOLE_ROW_DIVIDER)}>
                  {runnable.map(({ label, command }) => (
                    <li key={label}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            type="button"
                            onClick={() => onRun(label, command)}
                            className={cn(
                              "group flex w-full items-center gap-2.5 px-3 py-2 text-left text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground",
                              CONSOLE_ROW_TEXT,
                            )}
                          >
                            <Play
                              className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                              style={{ color: "var(--primary)" }}
                            />
                            <span className="flex-1 truncate font-mono">{label}</span>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{command}</TooltipContent>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              )}
              <div className={cn("px-3 py-2", CONSOLE_ROW_DIVIDER)}>
                <Button size="xs" variant="outline" onClick={openEdit}>
                  {runnable.length > 0 || envEntries.length > 0 ? "Edit…" : "Configure…"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </ConsoleCard>
  );
}
