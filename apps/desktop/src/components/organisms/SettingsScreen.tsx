import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { ArrowLeft, SlidersHorizontal, Server, Activity, Bell, Plug, Info } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { useSettings } from "@/store/settings";
import { useBackend } from "@/store/backend";

const SECTION_LABEL = "font-mono text-[10px] font-semibold tracking-[0.15em] text-foreground/70 uppercase";
const FIELD_LABEL = "font-mono text-[9px] tracking-[0.2em] text-muted-foreground/60 uppercase";

export function SettingsScreen({
  onClose,
  activeTab,
  onTabChange,
}: {
  onClose: () => void;
  activeTab: string;
  onTabChange: (tab: string) => void;
}) {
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
      } catch {
        toast.error("Could not enable deterministic status", {
          description: "Failed to install Claude Code hooks in ~/.claude/settings.json.",
        });
        return; // leave the toggle off — don't persist a half-enabled state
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
        <Tabs value={activeTab} onValueChange={onTabChange} orientation="vertical" className="mx-auto max-w-4xl gap-8">
          <TabsList variant="line" className="w-40 shrink-0">
            <TabsTrigger value="general" className="gap-2">
              <SlidersHorizontal className="size-3.5" />
              General
            </TabsTrigger>
            <TabsTrigger value="machines" className="gap-2">
              <Server className="size-3.5" />
              Machines
            </TabsTrigger>
            <TabsTrigger value="usage" className="gap-2">
              <Activity className="size-3.5" />
              Usage
            </TabsTrigger>
            <TabsTrigger value="notifications" className="gap-2">
              <Bell className="size-3.5" />
              Notifications
            </TabsTrigger>
            <TabsTrigger value="integrations" className="gap-2">
              <Plug className="size-3.5" />
              Integrations
            </TabsTrigger>
            <TabsTrigger value="about" className="gap-2">
              <Info className="size-3.5" />
              About
            </TabsTrigger>
          </TabsList>

          <div className="min-h-[20rem] flex-1">
            <TabsContent value="general" className="flex max-w-md flex-col gap-6">
              <section className="flex flex-col gap-4">
                <span className={SECTION_LABEL}>Appearance</span>

                <div className="flex flex-col gap-2">
                  <Label className={FIELD_LABEL}>Terminal font size</Label>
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
                  <Label htmlFor="settings-terminal-theme" className={FIELD_LABEL}>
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
              </section>

              <section className="flex flex-col gap-4 border-t border-border/40 pt-5">
                <span className={SECTION_LABEL}>Workspace Defaults</span>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="settings-default-agent" className={FIELD_LABEL}>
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
                  <Label className={FIELD_LABEL}>Default launch options</Label>
                  <LaunchControls
                    value={settings.defaultLaunchOptions ?? {}}
                    onChange={(next) => settings.update({ defaultLaunchOptions: next })}
                  />
                </div>
              </section>

              <section className="flex flex-col gap-4 border-t border-border/40 pt-5">
                <span className={SECTION_LABEL}>Connection</span>

                <div className="flex flex-col gap-2">
                  <Label htmlFor="settings-backend-url" className={FIELD_LABEL}>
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
              </section>

              <section className="flex flex-col gap-4 border-t border-border/40 pt-5">
                <span className={SECTION_LABEL}>Agent Status</span>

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
              </section>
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
                <span className={FIELD_LABEL}>Notify when</span>
                <ToggleRow id="notif-blocked" label="Agent is blocked" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
                <ToggleRow id="notif-done" label="Agent finishes (done)" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
                <span className={cn("mt-1", FIELD_LABEL)}>Delivery</span>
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
