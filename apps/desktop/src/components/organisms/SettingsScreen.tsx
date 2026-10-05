import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { isTypingTarget } from "@/lib/useGlobalShortcuts";
import { ArrowLeft, RotateCcw } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import type { BillingPlan } from "@/store/settings";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { SettingsSectionHeader } from "@/components/molecules/SettingsSectionHeader";
import { PreviewBrowserPathRow } from "@/components/molecules/PreviewBrowserPathRow";
import { FormRow } from "@/components/molecules/FormRow";
import { MachineAccounts } from "@/components/organisms/MachineAccounts";
import { ChangelogPanel } from "@/components/organisms/ChangelogPanel";
import { AboutDiagnostics } from "@/components/organisms/AboutDiagnostics";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { type AgentId } from "@/lib/agents";
import { DARK_THEMES, SYSTEM_THEME, TERMINAL_THEMES, DEFAULT_TERMINAL_FONT_SIZE } from "@/lib/terminalThemes";
import {
  MIN_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  TERMINAL_SCROLLBACK_OPTIONS,
  clampTerminalFontSize,
  zoomTerminalFontSize,
} from "@/lib/terminalPreferences";
import { ThemeSelect } from "@/components/molecules/ThemeSelect";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { useSettings } from "@/store/settings";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { AgentPicker } from "@/components/molecules/AgentPicker";

const THEME_OPTIONS = [{ id: SYSTEM_THEME, name: "System" }, ...TERMINAL_THEMES];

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
  const [closed, setClosed] = useState(false);
  const [fontSizeDraft, setFontSizeDraft] = useState<string | null>(null);

  function commitFontSizeDraft() {
    if (fontSizeDraft === null) return;
    const next = Number(fontSizeDraft);
    setFontSizeDraft(null);
    if (fontSizeDraft.trim() === "" || Number.isNaN(next)) return;
    settings.update({ terminalFontSize: clampTerminalFontSize(next) });
  }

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

  // Visiting About marks the current version "seen" — clears the new-version
  // dot on the header's Settings gear (#275).
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  useEffect(() => {
    if (settings.loaded && activeTab === "about" && currentVersion && settings.lastSeenVersion !== currentVersion) {
      void settings.update({ lastSeenVersion: currentVersion });
    }
  }, [settings, settings.loaded, activeTab, currentVersion, settings.lastSeenVersion, settings.update]);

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
          <p className="font-mono text-micro text-subtle-foreground">
            Changes apply immediately.
          </p>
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
                    <Eyebrow as={Label} htmlFor="settings-terminal-font-size" tone="field">
                      Terminal font size
                    </Eyebrow>
                    <div className="flex items-center gap-3">
                      <Button
                        variant="outline"
                        size="icon-xs"
                        onClick={() =>
                          settings.update({ terminalFontSize: zoomTerminalFontSize(settings.terminalFontSize, "out") })
                        }
                        disabled={settings.terminalFontSize <= MIN_TERMINAL_FONT_SIZE}
                        aria-label="Decrease font size"
                      >
                        −
                      </Button>
                      <Input
                        id="settings-terminal-font-size"
                        type="number"
                        min={MIN_TERMINAL_FONT_SIZE}
                        max={MAX_TERMINAL_FONT_SIZE}
                        value={fontSizeDraft ?? settings.terminalFontSize}
                        onChange={(e) => setFontSizeDraft(e.target.value)}
                        onBlur={commitFontSizeDraft}
                        onKeyDown={(e) => { if (e.key === "Enter") commitFontSizeDraft(); }}
                        className="w-14 text-center tabular-nums"
                      />
                      <Button
                        variant="outline"
                        size="icon-xs"
                        onClick={() =>
                          settings.update({ terminalFontSize: zoomTerminalFontSize(settings.terminalFontSize, "in") })
                        }
                        disabled={settings.terminalFontSize >= MAX_TERMINAL_FONT_SIZE}
                        aria-label="Increase font size"
                      >
                        +
                      </Button>
                      <span className="font-mono text-micro text-subtle-foreground">px</span>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => settings.update({ terminalFontSize: DEFAULT_TERMINAL_FONT_SIZE })}
                        disabled={settings.terminalFontSize === DEFAULT_TERMINAL_FONT_SIZE}
                        aria-label="Reset to default font size"
                      >
                        <RotateCcw className="size-3.5" />
                      </Button>
                    </div>
                    <div
                      className="rounded border border-border bg-muted/20 px-3 py-2 font-mono text-subtle-foreground"
                      style={{ fontSize: settings.terminalFontSize }}
                    >
                      $ atelier run --agent claude
                    </div>
                  </div>

                  {/* Theme — drives both the terminal palette and the app chrome */}
                  <FormRow label="Theme" htmlFor="settings-terminal-theme">
                    <ThemeSelect
                      id="settings-terminal-theme"
                      value={settings.terminalTheme}
                      options={THEME_OPTIONS}
                      onValueChange={(v) => settings.update({ terminalTheme: v })}
                    />
                  </FormRow>

                  {settings.terminalTheme === SYSTEM_THEME && (
                    <FormRow
                      label="Dark theme"
                      htmlFor="settings-system-dark-theme"
                      helper="Used while the OS is in dark mode; Atelier Light is used otherwise."
                    >
                      <ThemeSelect
                        id="settings-system-dark-theme"
                        value={settings.systemDarkTheme}
                        options={DARK_THEMES}
                        onValueChange={(v) => settings.update({ systemDarkTheme: v })}
                      />
                    </FormRow>
                  )}

                  <ToggleRow
                    id="settings-screen-reader-mode"
                    label="Terminal screen-reader output"
                    helper="Optimizes terminal rendering for assistive tech. Doesn't affect the rest of the app."
                    checked={settings.screenReaderMode}
                    onChange={(v) => settings.update({ screenReaderMode: v })}
                  />
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Terminal" scope="machine" />

                  <FormRow
                    label="Scrollback"
                    htmlFor="settings-terminal-scrollback"
                    helper="Lines of history each terminal keeps. Larger values use more memory."
                  >
                    <Select
                      value={String(settings.terminalScrollback)}
                      onValueChange={(v) => settings.update({ terminalScrollback: Number(v) })}
                    >
                      <SelectTrigger id="settings-terminal-scrollback" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TERMINAL_SCROLLBACK_OPTIONS.map((lines) => (
                          <SelectItem key={lines} value={String(lines)}>
                            {`${lines.toLocaleString("en-US")} lines`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormRow>

                  <ToggleRow
                    id="settings-copy-on-select"
                    label="Copy on select"
                    helper="Copies terminal text to the clipboard as soon as you select it with the mouse."
                    checked={settings.copyOnSelect}
                    onChange={(v) => settings.update({ copyOnSelect: v })}
                  />
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Workspace Defaults" scope="synced" />

                  <FormRow
                    label="Agent for new workspaces"
                    htmlFor="settings-default-agent"
                    helper="Existing workspaces keep the agent they were created with."
                  >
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
                  </FormRow>
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Browser" scope="machine" />
                  <PreviewBrowserPathRow
                    value={settings.previewBrowserPath}
                    onChange={(v) => settings.update({ previewBrowserPath: v })}
                  />
                </section>

                <section className="flex flex-col gap-5 border-t border-border/40 pt-6">
                  <SettingsSectionHeader title="Launch Options" scope="machine" />

                  <FormRow
                    label="Default launch options for new sessions"
                    htmlFor="settings-default-launch-options"
                    groupLabel
                    helper="Used when a workspace has no launch defaults of its own."
                  >
                    <LaunchControls
                      agentId={settings.defaultAgentId}
                      value={settings.defaultLaunchOptions ?? {}}
                      onChange={(next) => settings.update({ defaultLaunchOptions: next })}
                    />
                  </FormRow>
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
                  <ToggleRow
                    id="settings-telemetry"
                    label="Send crash & error reports to Sentry"
                    helper="Applies immediately in the app; native crash reporting needs a restart to pick up changes."
                    checked={settings.telemetryEnabled}
                    onChange={(v) => settings.update({ telemetryEnabled: v })}
                  />
                </section>
              </TabsContent>

              <TabsContent value="machines" className="max-w-2xl">
                <MachineAccounts />
              </TabsContent>

              <TabsContent value="notifications" className="flex max-w-md flex-col gap-5">
                <ToggleRow id="notif-enabled" label="Enable notifications" checked={n.enabled} onChange={(v) => set({ enabled: v })} />
                <fieldset className="m-0 flex flex-col gap-4 border-t-0 border-r-0 border-b-0 border-l border-border/40 p-0 pl-4">
                  <Eyebrow as="legend" tone="field">Notify me when</Eyebrow>
                  <ToggleRow id="notif-blocked" label="Agent is blocked" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
                  <ToggleRow id="notif-done" label="Agent finishes a task" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
                </fieldset>
                <fieldset className="m-0 flex flex-col gap-4 border-t-0 border-r-0 border-b-0 border-l border-border/40 p-0 pl-4">
                  <Eyebrow as="legend" tone="field">Delivery</Eyebrow>
                  <ToggleRow id="notif-toast" label="In-app toast" checked={n.toast} disabled={!n.enabled} onChange={(v) => set({ toast: v })} />
                  <ToggleRow id="notif-system" label="System notification" checked={n.system} disabled={!n.enabled} onChange={(v) => set({ system: v })} />
                  <div className="border-t-0 border-r-0 border-b-0 border-l border-border/40 pl-4">
                    <ToggleRow id="notif-system-unfocused" label="Only when window unfocused" checked={n.systemOnlyWhenUnfocused} disabled={!n.enabled || !n.system} onChange={(v) => set({ systemOnlyWhenUnfocused: v })} />
                  </div>
                  <ToggleRow id="notif-sound" label="Play sound" checked={n.sound} disabled={!n.enabled} onChange={(v) => set({ sound: v })} />
                </fieldset>
              </TabsContent>

              <TabsContent value="about" className="flex max-w-2xl flex-col gap-6">
                <AboutDiagnostics />
                <ChangelogPanel />
              </TabsContent>
            </div>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
