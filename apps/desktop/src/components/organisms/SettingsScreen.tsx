import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isTypingTarget } from "@/lib/useGlobalShortcuts";
import { ArrowLeft, Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import type { BillingPlan } from "@/store/settings";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { SettingsSectionHeader } from "@/components/molecules/SettingsSectionHeader";
import { PreviewBrowserPathRow } from "@/components/molecules/PreviewBrowserPathRow";
import { MachineAccounts } from "@/components/organisms/MachineAccounts";
import { SshHostsTab } from "@/components/organisms/SshHostsTab";
import { ChangelogPanel } from "@/components/organisms/ChangelogPanel";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { type AgentId } from "@/lib/agents";
import { TERMINAL_THEMES } from "@/lib/terminalThemes";
import { cn } from "@/lib/utils";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { useSettings } from "@/store/settings";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { AgentPicker } from "@/components/molecules/AgentPicker";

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
  const [launchOptionsSaved, setLaunchOptionsSaved] = useState(false);
  const launchOptionsSavedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [closed, setClosed] = useState(false);

  // Unmounts the Dialog synchronously before calling onClose so the focus
  // trap's document-level listeners are torn down before the caller's own
  // refocus (e.g. App.tsx's focusActivePane call, fired synchronously in
  // the same handler) runs — otherwise the still-active trap immediately
  // yanks focus back into Settings. `onCloseAutoFocus` alone (below) is not
  // enough: the trap's own focusin/focusout listeners revert focus before
  // Radix's autofocus-on-unmount logic even runs (verified empirically).
  function close() {
    flushSync(() => setClosed(true));
    onClose();
  }

  useEffect(() => () => clearTimeout(launchOptionsSavedTimer.current), []);

  // Visiting About marks the current version "seen" — clears the new-version
  // dot on the header's Settings gear (#275).
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  useEffect(() => {
    if (settings.loaded && activeTab === "about" && currentVersion && settings.lastSeenVersion !== currentVersion) {
      void settings.update({ lastSeenVersion: currentVersion });
    }
  }, [settings.loaded, activeTab, currentVersion, settings.lastSeenVersion, settings.update]);

  function flashLaunchOptionsSaved() {
    setLaunchOptionsSaved(true);
    clearTimeout(launchOptionsSavedTimer.current);
    launchOptionsSavedTimer.current = setTimeout(() => setLaunchOptionsSaved(false), 1500);
  }

  if (closed) return null;

  // A persisted mainView can name a tab that no longer exists (e.g. "usage",
  // promoted to its own top-level view — see #346) — fall back to the first
  // tab rather than rendering Radix Tabs with a value that matches no
  // TabsTrigger/TabsContent, which would otherwise render a blank panel.
  const validActiveTab = SETTINGS_TABS.some((t) => t.id === activeTab) ? activeTab : SETTINGS_TABS[0].id;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => {
          if (isTypingTarget(e.target instanceof Element ? e.target : null)) e.preventDefault();
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="top-0 left-0 flex h-full max-h-full w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-background p-0 ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <DialogDescription className="sr-only">Application settings</DialogDescription>
        <header className="flex items-center gap-2 border-b border-border bg-card/60 px-4 py-2">
          <Button variant="ghost" size="icon-sm" onClick={close} aria-label="Back">
            <ArrowLeft className="size-4" />
          </Button>
          <h1 className="font-mono text-xs font-semibold tracking-[0.2em] uppercase">
            Settings
          </h1>
        </header>

        <div className="flex-1 overflow-y-auto p-8">
          <Tabs value={validActiveTab} onValueChange={onTabChange} orientation="vertical" className="mx-auto max-w-4xl gap-10">
            <TabsList variant="line" className="w-40 shrink-0">
              {SETTINGS_TABS.map(({ id, label, icon: Icon }) => (
                <TabsTrigger key={id} value={id} className="gap-2">
                  <Icon className="size-3.5" />
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>

            <div className="min-h-[20rem] flex-1">
              <TabsContent value="general" className="flex max-w-md flex-col gap-8">
                <section className="flex flex-col gap-5">
                  <SettingsSectionHeader title="Appearance" scope="machine" />

                  <div className="flex flex-col gap-2">
                    <Eyebrow as={Label} tone="field">Terminal font size</Eyebrow>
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
                      <span className="font-mono text-micro text-subtle-foreground">px</span>
                    </div>
                  </div>

                  {/* Theme — drives both the terminal palette and the app chrome */}
                  <div className="flex flex-col gap-2">
                    <Eyebrow as={Label} htmlFor="settings-terminal-theme" tone="field">
                      Theme
                    </Eyebrow>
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

                  <ToggleRow
                    id="settings-screen-reader-mode"
                    label="Screen reader mode"
                    checked={settings.screenReaderMode}
                    onChange={(v) => settings.update({ screenReaderMode: v })}
                  />
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Workspace Defaults" scope="synced" />

                  <div className="flex flex-col gap-2">
                    <Eyebrow as={Label} htmlFor="settings-default-agent" tone="field">
                      Default agent
                    </Eyebrow>
                    <Select
                      value={settings.defaultAgentId}
                      onValueChange={(v) => settings.update({ defaultAgentId: v as AgentId })}
                    >
                      <SelectTrigger id="settings-default-agent" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <AgentPicker selectedId={settings.defaultAgentId} />
                      </SelectContent>
                    </Select>
                  </div>
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Preview" scope="machine" />
                  <PreviewBrowserPathRow
                    value={settings.previewBrowserPath}
                    onChange={(v) => settings.update({ previewBrowserPath: v })}
                  />
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Launch Options" scope="machine" />

                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-1.5">
                      <Eyebrow as={Label} tone="field">Default launch options</Eyebrow>
                      <Check
                        className={cn(
                          "size-3 text-pulse transition-opacity",
                          launchOptionsSaved ? "opacity-100" : "opacity-0",
                        )}
                        aria-hidden={!launchOptionsSaved}
                      />
                      {launchOptionsSaved && <span className="sr-only">Saved</span>}
                    </div>
                    <LaunchControls
                      agentId={settings.defaultAgentId}
                      value={settings.defaultLaunchOptions ?? {}}
                      onChange={(next) => {
                        settings.update({ defaultLaunchOptions: next });
                        flashLaunchOptionsSaved();
                      }}
                    />
                  </div>
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Usage" scope="synced" />
                  <div className="flex flex-col gap-2">
                    <Eyebrow tone="field">Billing</Eyebrow>
                    <SegmentedControl<BillingPlan>
                      value={settings.billingPlan}
                      options={["subscription", "apiCredits"] as const}
                      onChange={(v) => settings.update({ billingPlan: v })}
                      labels={{ subscription: "Subscription", apiCredits: "API credits" }}
                    />
                    <p className="font-mono text-micro text-subtle-foreground">
                      Subscription leads with quota, since dollar figures are only an equivalent estimate. API credits leads with cost.
                    </p>
                  </div>
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Privacy" scope="machine" />
                  <div className="flex flex-col gap-1.5">
                    <ToggleRow
                      id="settings-telemetry"
                      label="Send crash & error reports to Sentry"
                      checked={settings.telemetryEnabled}
                      onChange={(v) => settings.update({ telemetryEnabled: v })}
                    />
                    <p className="font-mono text-micro text-subtle-foreground">
                      Applies immediately in the app; native crash reporting needs a restart to pick up changes.
                    </p>
                  </div>
                </section>
              </TabsContent>

              <TabsContent value="machines" className="max-w-2xl">
                <MachineAccounts />
              </TabsContent>

              <TabsContent value="sshHosts" className="max-w-2xl">
                <SshHostsTab />
              </TabsContent>

              <TabsContent value="notifications" className="flex max-w-md flex-col gap-5">
                <ToggleRow id="notif-enabled" label="Enable notifications" checked={n.enabled} onChange={(v) => set({ enabled: v })} />
                <div className="flex flex-col gap-4 border-l border-border/40 pl-4">
                  <Eyebrow as="h2" tone="field">Notify when</Eyebrow>
                  <ToggleRow id="notif-blocked" label="Agent is blocked" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
                  <ToggleRow id="notif-done" label="Agent finishes (done)" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
                  <Eyebrow as="h2" tone="field" className="mt-1">Delivery</Eyebrow>
                  <ToggleRow id="notif-toast" label="In-app toast" checked={n.toast} disabled={!n.enabled} onChange={(v) => set({ toast: v })} />
                  <ToggleRow id="notif-system" label="System notification" checked={n.system} disabled={!n.enabled} onChange={(v) => set({ system: v })} />
                  <div className="pl-4">
                    <ToggleRow id="notif-system-unfocused" label="Only when window unfocused" checked={n.systemOnlyWhenUnfocused} disabled={!n.enabled || !n.system} onChange={(v) => set({ systemOnlyWhenUnfocused: v })} />
                  </div>
                  <ToggleRow id="notif-sound" label="Play sound" checked={n.sound} disabled={!n.enabled} onChange={(v) => set({ sound: v })} />
                </div>
              </TabsContent>

              <TabsContent value="about" className="max-w-2xl">
                <ChangelogPanel />
              </TabsContent>
            </div>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
