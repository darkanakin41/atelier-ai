import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CommandField } from "@/components/molecules/CommandField";
import { EnvVarEditor } from "@/components/molecules/EnvVarEditor";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CONSOLE_ROW_DIVIDER, CONSOLE_ROW_TEXT } from "@/lib/consoleStyles";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { Chip } from "@/components/atoms/Chip";
import { readAtelierConfig } from "@/lib/atelierConfig";
import { rowsFromEnv, envFromRows, invalidEnvKeys, type EnvRow } from "@/lib/envRows";
import { resolveInheritedEnv } from "@/lib/resolveInheritedConfig";
import { useWorkspaces } from "@/store/workspaces";
import { useProjects } from "@/store/projects";

type Props = {
  workspaceId: string;
  folder: string;
  remoteHost?: string;
  onRun: (label: string, command: string) => void;
};

export function WorkspaceConfigPanel({ workspaceId, folder, remoteHost, onRun }: Props) {
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId));
  const updateConfig = useWorkspaces((s) => s.updateConfig);
  const envEditRequest = useWorkspaces((s) => s.envEditRequest[workspaceId] ?? 0);
  const project = useProjects((s) => s.projects.find((p) => p.id === workspace?.projectId));

  const panelId = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [envRows, setEnvRows] = useState<EnvRow[]>([]);
  const [setupDraft, setSetupDraft] = useState("");
  const [runDraft, setRunDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // One-time migration from the legacy `.atelier/config.json` file into the
  // workspace store — see Workspace.configMigrated. Local-only: the legacy
  // file lives on the local filesystem (`local_read_file`), so there's
  // nothing to migrate for a remote workspace.
  const migrated = workspace?.configMigrated;
  useEffect(() => {
    if (migrated || remoteHost) return;
    let cancelled = false;
    readAtelierConfig(folder).then((legacy) => {
      if (cancelled) return;
      const current = useWorkspaces.getState().workspaces.find((w) => w.id === workspaceId);
      void updateConfig(workspaceId, { env: current?.env, setup: legacy.setup, run: legacy.run });
    });
    return () => {
      cancelled = true;
    };
  }, [workspaceId, folder, migrated, remoteHost, updateConfig]);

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

  const badEnvKeys = remoteHost ? invalidEnvKeys(envRows) : [];

  const handleSave = async () => {
    if (badEnvKeys.length > 0) return;
    setSaving(true);
    setSaveError(null);
    try {
      await updateConfig(workspaceId, {
        env: envFromRows(envRows),
        setup: setupDraft.trim() || undefined,
        run: runDraft.trim() || undefined,
      });
      setEditing(false);
    } catch (err) {
      setSaveError(`Couldn't save: ${err instanceof Error ? err.message : String(err)}`);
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

  const workspaceEnvKeys = new Set(Object.keys(workspace.env ?? {}));
  const effectiveEnv = resolveInheritedEnv(project?.env, workspace.env);
  const envEntries = Object.entries(effectiveEnv ?? {});

  const overriddenKeys = new Set(envRows.map((r) => r.key.trim()).filter(Boolean));
  const inheritedOnlyRows = Object.entries(project?.env ?? {}).filter(([key]) => !overriddenKeys.has(key));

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
                {remoteHost && (
                  <p className="font-mono text-xs text-subtle-foreground">
                    Sent to {remoteHost} as shell exports — visible to other users on a shared host via its process list.
                  </p>
                )}
                <EnvVarEditor rows={envRows} onChange={setEnvRows} />
                {badEnvKeys.length > 0 && (
                  <p className="font-mono text-xs text-destructive">
                    Invalid for remote — must start with a letter or underscore, then letters/digits/underscores: {badEnvKeys.join(", ")}
                  </p>
                )}
                {inheritedOnlyRows.map(([key, value]) => (
                  <div key={key} className="flex items-center gap-1.5">
                    <Chip tone="info">From project</Chip>
                    <p className="flex-1 truncate font-mono text-xs text-muted-foreground" title={`${key}=${value}`}>
                      {key}=<span className="text-subtle-foreground">{value}</span>
                    </p>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setEnvRows((rows) => [...rows, { key, value }])}
                    >
                      Override
                    </Button>
                  </div>
                ))}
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
                <p className="font-mono text-xs text-destructive">{saveError}</p>
              )}
              <div className="flex gap-1.5">
                <Button size="xs" onClick={() => void handleSave()} disabled={saving || badEnvKeys.length > 0}>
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
                    <div key={key} className="flex items-center gap-1.5">
                      <p
                        className={cn(
                          "truncate font-mono text-xs",
                          workspaceEnvKeys.has(key) ? "text-muted-foreground" : "text-subtle-foreground",
                        )}
                        title={`${key}=${value}`}
                      >
                        {key}=<span className="text-subtle-foreground">{value}</span>
                      </p>
                      {!workspaceEnvKeys.has(key) && <Chip tone="info">From project</Chip>}
                    </div>
                  ))}
                </div>
              )}
              {runnable.length === 0 ? (
                <EmptyState
                  icon={Play}
                  title="No setup or run command yet."
                  description="Add commands to launch this workspace from the panel."
                  action={{ label: "Set up commands", onClick: () => setEditing(true) }}
                  className={cn("py-4", CONSOLE_ROW_DIVIDER)}
                />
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
