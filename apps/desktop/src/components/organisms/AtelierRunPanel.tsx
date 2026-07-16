import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CommandField } from "@/components/molecules/CommandField";
import { readAtelierConfig, writeAtelierConfig, type AtelierConfig } from "@/lib/atelierConfig";
import { useConfirm } from "@/lib/useConfirm";

type Props = {
  folder: string;
  onRun: (label: string, command: string) => void;
};

export function AtelierRunPanel({ folder, onRun }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [config, setConfig] = useState<AtelierConfig>({});
  const [editing, setEditing] = useState(false);
  const [setupDraft, setSetupDraft] = useState("");
  const [runDraft, setRunDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { confirm, confirmDialogJsx } = useConfirm();

  useEffect(() => {
    let cancelled = false;
    readAtelierConfig(folder).then((loaded) => {
      if (cancelled) return;
      setConfig(loaded);
      setSetupDraft(loaded.setup ?? "");
      setRunDraft(loaded.run ?? "");
    });
    return () => {
      cancelled = true;
    };
  }, [folder]);

  const handleSave = async () => {
    setSaving(true);
    setSaveError(null);
    const next: AtelierConfig = {
      setup: setupDraft.trim() || undefined,
      run: runDraft.trim() || undefined,
    };
    try {
      await writeAtelierConfig(folder, next);
      setConfig(next);
      setEditing(false);
    } catch {
      setSaveError("Failed to save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    const dirty = setupDraft.trim() !== (config.setup ?? "") || runDraft.trim() !== (config.run ?? "");
    if (dirty) {
      const ok = await confirm({
        title: "Discard changes?",
        description: "Your edits to the run commands will be lost.",
        confirmLabel: "Discard",
        cancelLabel: "Keep editing",
        destructive: true,
      });
      if (!ok) return;
    }
    setSetupDraft(config.setup ?? "");
    setRunDraft(config.run ?? "");
    setSaveError(null);
    setEditing(false);
  };

  const runnable = [
    { label: "Setup", command: config.setup },
    { label: "Run", command: config.run },
  ].filter((entry): entry is { label: string; command: string } => !!entry.command);

  return (
    <div>
      {confirmDialogJsx}
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-muted/40"
      >
        {collapsed
          ? <ChevronRight className="size-2.5 shrink-0 text-muted-foreground/40" />
          : <ChevronDown className="size-2.5 shrink-0 text-muted-foreground/40" />
        }
        <span className="text-[9px] font-medium uppercase tracking-[0.2em] text-muted-foreground/50">
          Run command
        </span>
      </button>

      {!collapsed && (
        <div className="mb-1 flex flex-col gap-2 px-2 py-1.5">
          {editing ? (
            <>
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
                <p className="font-mono text-[10px] text-destructive/70">{saveError}</p>
              )}
              <div className="flex gap-1.5">
                <Button size="xs" onClick={() => void handleSave()} disabled={saving}>
                  Save
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void handleCancel()} disabled={saving}>
                  Cancel
                </Button>
              </div>
            </>
          ) : (
            <>
              {runnable.length === 0 ? (
                <p className="font-mono text-[10px] text-muted-foreground/30">No run command configured.</p>
              ) : (
                runnable.map(({ label, command }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => onRun(label, command)}
                    title={command}
                    className="group flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                  >
                    <Play className="size-2.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" style={{ color: "var(--amber)" }} />
                    <span className="flex-1 truncate font-mono">{label}</span>
                  </button>
                ))
              )}
              <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
                {runnable.length > 0 ? "Edit…" : "Configure…"}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
