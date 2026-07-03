import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusDot } from "@/components/atoms/StatusDot";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { MachineAccounts } from "@/components/organisms/MachineAccounts";
import { UsageTab } from "@/components/organisms/UsageTab";
import { IntegrationsTab } from "@/components/organisms/IntegrationsTab";
import { ChangelogPanel } from "@/components/organisms/ChangelogPanel";
import { AGENTS, type AgentId } from "@/lib/agents";
import { TERMINAL_THEMES } from "@/lib/terminalThemes";
import { useSettings } from "@/store/settings";
import { useBackend } from "@/store/backend";

export function SettingsScreen({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const n = settings.notifications;
  const set = (patch: Partial<typeof n>) => settings.update({ notifications: { ...n, ...patch } });
  const { url, online, setUrl } = useBackend();
  const [urlDraft, setUrlDraft] = useState(url);

  const onToggleDeterministic = async (next: boolean) => {
    const { statusHooks, update } = useSettings.getState();
    if (next) {
      try {
        await invoke("install_status_hooks", { host: null });
      } catch (e) {
        console.warn("Failed to install status hooks", e);
      }
      await update({ deterministicStatus: true, statusHooks: { ...statusHooks, local: true } });
    } else {
      try {
        await invoke("uninstall_status_hooks", { host: null });
      } catch {
        /* best-effort */
      }
      for (const h of statusHooks.hosts) {
        try {
          await invoke("uninstall_status_hooks", { host: h });
        } catch {
          /* best-effort */
        }
      }
      await update({ deterministicStatus: false, statusHooks: { local: false, hosts: [] } });
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-background">
      <header className="flex items-center gap-2 border-b border-border bg-card/60 px-4 py-2">
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Back">
          <ArrowLeft className="size-4" />
        </Button>
        <span className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
          Settings
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-6">
        <Tabs defaultValue="general" orientation="vertical" className="mx-auto max-w-4xl gap-8">
          <TabsList variant="line" className="w-40 shrink-0">
            <TabsTrigger value="general">General</TabsTrigger>
            <TabsTrigger value="machines">Machines</TabsTrigger>
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
            <TabsTrigger value="integrations">Integrations</TabsTrigger>
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>

          <div className="min-h-[20rem] flex-1">
            <TabsContent value="general" className="flex max-w-md flex-col gap-5">
              {/* Terminal font size */}
              <div className="flex flex-col gap-2">
                <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
                  Terminal font size
                </Label>
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() =>
                      settings.update({ terminalFontSize: Math.max(10, settings.terminalFontSize - 1) })
                    }
                    disabled={settings.terminalFontSize <= 10}
                    aria-label="Decrease font size"
                  >
                    −
                  </Button>
                  <span className="w-8 text-center font-mono text-sm tabular-nums">
                    {settings.terminalFontSize}
                  </span>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={() =>
                      settings.update({ terminalFontSize: Math.min(20, settings.terminalFontSize + 1) })
                    }
                    disabled={settings.terminalFontSize >= 20}
                    aria-label="Increase font size"
                  >
                    +
                  </Button>
                  <span className="font-mono text-[10px] text-muted-foreground/50">px</span>
                </div>
              </div>

              {/* Theme — drives both the terminal palette and the app chrome */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-terminal-theme"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Theme
                </Label>
                <Select
                  value={settings.terminalTheme}
                  onValueChange={(v) => settings.update({ terminalTheme: v })}
                >
                  <SelectTrigger id="settings-terminal-theme" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TERMINAL_THEMES.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Default agent */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-default-agent"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Default agent
                </Label>
                <Select
                  value={settings.defaultAgentId}
                  onValueChange={(v) => settings.update({ defaultAgentId: v as AgentId })}
                >
                  <SelectTrigger id="settings-default-agent" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(AGENTS).map(([id, def]) => (
                      <SelectItem key={id} value={id}>
                        {def.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex flex-col gap-2">
                <Label className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">
                  Default launch options
                </Label>
                <LaunchControls
                  value={settings.defaultLaunchOptions ?? {}}
                  onChange={(next) => settings.update({ defaultLaunchOptions: next })}
                />
              </div>

              {/* Backend URL */}
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor="settings-backend-url"
                  className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase"
                >
                  Backend URL
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="settings-backend-url"
                    aria-label="Backend URL"
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    placeholder="http://localhost:3000"
                    className="font-mono text-xs"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setUrl(urlDraft)}
                    disabled={urlDraft === url}
                  >
                    Save
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <StatusDot status={online ? "working" : "idle"} />
                  <span className="font-mono text-[10px] text-muted-foreground/60">
                    {online ? "Connected" : "Disconnected"}
                  </span>
                </div>
              </div>

              {/* Deterministic agent status */}
              <div className="flex flex-col gap-2">
                <ToggleRow
                  id="settings-deterministic-status"
                  label="Deterministic agent status (Claude Code hooks)"
                  checked={settings.deterministicStatus}
                  onChange={onToggleDeterministic}
                />
                <p className="font-mono text-[10px] leading-relaxed text-muted-foreground/50">
                  Derive agent status from Claude Code lifecycle hooks instead of screen heuristics.
                  Installs opt-in hooks in ~/.claude/settings.json.
                </p>
              </div>
            </TabsContent>

            <TabsContent value="machines" className="max-w-2xl">
              <MachineAccounts />
            </TabsContent>

            <TabsContent value="usage" className="max-w-2xl">
              <UsageTab />
            </TabsContent>

            <TabsContent value="notifications" className="flex max-w-md flex-col gap-4">
              <ToggleRow id="notif-enabled" label="Enable notifications" checked={n.enabled} onChange={(v) => set({ enabled: v })} />
              <div className="flex flex-col gap-3 border-l border-border/40 pl-3">
                <span className="font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">Notify when</span>
                <ToggleRow id="notif-blocked" label="Agent is blocked" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
                <ToggleRow id="notif-done" label="Agent finishes (done)" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
                <span className="mt-1 font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase">Delivery</span>
                <ToggleRow id="notif-toast" label="In-app toast" checked={n.toast} disabled={!n.enabled} onChange={(v) => set({ toast: v })} />
                <ToggleRow id="notif-system" label="System notification" checked={n.system} disabled={!n.enabled} onChange={(v) => set({ system: v })} />
                <div className="pl-4">
                  <ToggleRow id="notif-system-unfocused" label="Only when window unfocused" checked={n.systemOnlyWhenUnfocused} disabled={!n.enabled || !n.system} onChange={(v) => set({ systemOnlyWhenUnfocused: v })} />
                </div>
                <ToggleRow id="notif-sound" label="Play sound" checked={n.sound} disabled={!n.enabled} onChange={(v) => set({ sound: v })} />
              </div>
            </TabsContent>

            <TabsContent value="integrations" className="max-w-2xl">
              <IntegrationsTab />
            </TabsContent>

            <TabsContent value="about" className="max-w-2xl">
              <ChangelogPanel />
            </TabsContent>
          </div>
        </Tabs>
      </div>
    </div>
  );
}
