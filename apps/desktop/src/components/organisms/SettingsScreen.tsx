import { useEffect, useRef, useState, type ReactNode } from "react";
import { isTypingTarget } from "@/lib/useGlobalShortcuts";
import { RotateCcw, Search } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleRow } from "@/components/molecules/ToggleRow";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import type { BillingPlan } from "@/store/settings";
import { LaunchControls } from "@/components/molecules/LaunchControls";
import { SettingsSectionHeader } from "@/components/molecules/SettingsSectionHeader";
import { PageFrame } from "@/components/molecules/PageFrame";
import { PageHeader } from "@/components/molecules/PageHeader";
import { PreviewBrowserPathRow } from "@/components/molecules/PreviewBrowserPathRow";
import { FormRow } from "@/components/molecules/FormRow";
import { ChangelogPanel } from "@/components/organisms/ChangelogPanel";
import { AboutDiagnostics } from "@/components/organisms/AboutDiagnostics";
import { AboutUpdates } from "@/components/organisms/AboutUpdates";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { type AgentId } from "@/lib/agents";
import {
  DARK_THEMES,
  SYSTEM_THEME,
  TERMINAL_THEMES,
  DEFAULT_TERMINAL_FONT_SIZE,
  DEFAULT_TERMINAL_THEME,
} from "@/lib/terminalThemes";
import {
  MIN_TERMINAL_FONT_SIZE,
  MAX_TERMINAL_FONT_SIZE,
  TERMINAL_SCROLLBACK_OPTIONS,
  clampTerminalFontSize,
  zoomTerminalFontSize,
} from "@/lib/terminalPreferences";
import { ThemeSelect } from "@/components/molecules/ThemeSelect";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { FieldLabel } from "@/components/atoms/FieldLabel";
import { useSettings } from "@/store/settings";
import { useNotificationPermission } from "@/lib/useNotificationPermission";
import { SETTINGS_TABS, SETTINGS_TAB_GROUPS } from "@/lib/settingsTabs";
import { cn } from "@/lib/utils";
import { DEFAULT_UI_SCALE, MAX_UI_SCALE, MIN_UI_SCALE, clampUiScale } from "@/lib/uiScale";
import { SETTINGS_SECTIONS, searchSettings, type SettingsSection, type SettingsSectionId } from "@/lib/settingsSearch";
import { useEscapeToClose } from "@/lib/useEscapeToClose";
import { ShortcutList } from "@/components/organisms/ShortcutList";
import { AgentPicker } from "@/components/molecules/AgentPicker";

const THEME_OPTIONS = [{ id: SYSTEM_THEME, name: "System" }, ...TERMINAL_THEMES];

// The store keeps its DEFAULTS private, so the ones this screen resets to are
// mirrored here — keep them in step with store/settings.ts.
const DEFAULT_SCREEN_READER_MODE = true;
const DEFAULT_COPY_ON_SELECT = false;
const DEFAULT_NOTIFICATIONS_ENABLED = true;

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
  const usageBudgetUsd = settings.usageBudgetUsd ?? 0;
  const uiScale = clampUiScale(settings.uiScale ?? DEFAULT_UI_SCALE);
  const set = (patch: Partial<typeof n>) => settings.update({ notifications: { ...n, ...patch } });
  const notificationPermission = useNotificationPermission(activeTab === "notifications");
  const [fontSizeDraft, setFontSizeDraft] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEscapeToClose(onClose);
  useEffect(() => headingRef.current?.focus(), []);

  function commitFontSizeDraft() {
    if (fontSizeDraft === null) return;
    const next = Number(fontSizeDraft);
    setFontSizeDraft(null);
    if (fontSizeDraft.trim() === "" || Number.isNaN(next)) return;
    settings.update({ terminalFontSize: clampTerminalFontSize(next) });
  }

  // Visiting About marks the current version "seen" — clears the new-version
  // dot on the header's Settings gear (#275).
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  useEffect(() => {
    if (settings.loaded && activeTab === "about" && currentVersion && settings.lastSeenVersion !== currentVersion) {
      void settings.update({ lastSeenVersion: currentVersion });
    }
  }, [settings, settings.loaded, activeTab, currentVersion, settings.lastSeenVersion, settings.update]);

  // A persisted mainView can name a tab that no longer exists (e.g. "usage",
  // promoted to its own top-level view — see #346) — fall back to the first
  // tab rather than rendering Radix Tabs with a value that matches no
  // TabsTrigger/TabsContent, which would otherwise render a blank panel.
  const validActiveTab = SETTINGS_TABS.some((t) => t.id === activeTab) ? activeTab : SETTINGS_TABS[0].id;
  const searching = query.trim() !== "";
  const { sections: matchingSections, shortcutGroups } = searchSettings(query);

  const sectionContent: Record<SettingsSectionId, ReactNode> = {
    appearance: (
      <>
        <SettingsSectionHeader title="Appearance" scope="machine" />

        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="settings-terminal-font-size">Terminal font size</FieldLabel>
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
            <span className="font-mono text-xs text-subtle-foreground">px</span>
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

        <div className="flex flex-col gap-2">
          <FieldLabel htmlFor="settings-ui-scale">UI scale</FieldLabel>
          <div className="flex items-center gap-3">
            <input
              id="settings-ui-scale"
              type="range"
              min={MIN_UI_SCALE}
              max={MAX_UI_SCALE}
              step={1}
              value={uiScale}
              aria-label="UI scale"
              aria-describedby="settings-ui-scale-helper"
              onChange={(e) => settings.update({ uiScale: clampUiScale(Number(e.target.value)) })}
              className="h-1.5 w-56 cursor-pointer accent-primary"
            />
            <span className="w-10 font-mono text-xs tabular-nums text-subtle-foreground">{uiScale}%</span>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => settings.update({ uiScale: DEFAULT_UI_SCALE })}
              disabled={uiScale === DEFAULT_UI_SCALE}
              aria-label="Reset to default UI scale"
            >
              <RotateCcw className="size-3.5" />
            </Button>
          </div>
          <p id="settings-ui-scale-helper" className="text-xs text-subtle-foreground">
            Scales the app chrome and text. Terminal font size is separate.
          </p>
        </div>

        {/* Theme — drives both the terminal palette and the app chrome */}
        <FormRow
          label="Theme"
          htmlFor="settings-terminal-theme"
          modified={settings.terminalTheme !== DEFAULT_TERMINAL_THEME}
          onReset={() => settings.update({ terminalTheme: DEFAULT_TERMINAL_THEME })}
        >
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
            modified={settings.systemDarkTheme !== DEFAULT_TERMINAL_THEME}
            onReset={() => settings.update({ systemDarkTheme: DEFAULT_TERMINAL_THEME })}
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
          modified={settings.screenReaderMode !== DEFAULT_SCREEN_READER_MODE}
          onReset={() => settings.update({ screenReaderMode: DEFAULT_SCREEN_READER_MODE })}
          onChange={(v) => settings.update({ screenReaderMode: v })}
        />
      </>
    ),
    terminal: (
      <>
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
          modified={settings.copyOnSelect !== DEFAULT_COPY_ON_SELECT}
          onReset={() => settings.update({ copyOnSelect: DEFAULT_COPY_ON_SELECT })}
          onChange={(v) => settings.update({ copyOnSelect: v })}
        />
      </>
    ),
    "workspace-defaults": (
      <>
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
      </>
    ),
    browser: (
      <>
        <SettingsSectionHeader title="Browser" scope="machine" />
        <PreviewBrowserPathRow
          value={settings.previewBrowserPath}
          onChange={(v) => settings.update({ previewBrowserPath: v })}
        />
      </>
    ),
    "launch-options": (
      <>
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
        <ToggleRow
          id="settings-chat-sessions"
          label="Chat sessions (experimental)"
          helper="Adds a Chat option to the launch options. Atelier then shows the conversation and its approvals itself, instead of the agent's terminal UI. For Claude Code and Pi, and for OpenCode 2 on this machine."
          checked={settings.chatSessions}
          onChange={(v) => settings.update({ chatSessions: v })}
        />
      </>
    ),
    usage: (
      <>
        <SettingsSectionHeader title="Usage" scope="synced" />
        <div className="flex flex-col gap-2">
          <FieldLabel as="span">Billing</FieldLabel>
          <SegmentedControl<BillingPlan>
            value={settings.billingPlan}
            options={["subscription", "apiCredits"] as const}
            onChange={(v) => settings.update({ billingPlan: v })}
            labels={{ subscription: "Subscription", apiCredits: "API credits" }}
          />
          <p className="text-xs text-subtle-foreground">
            Subscription leads with quota, since dollar figures are only an equivalent estimate. API credits leads with cost.
          </p>
        </div>

        <FormRow
          label="Monthly usage budget"
          htmlFor="settings-usage-budget"
          modified={usageBudgetUsd !== 0}
          onReset={() => settings.update({ usageBudgetUsd: 0 })}
        >
          <Input
            id="settings-usage-budget"
            type="number"
            min={0}
            step={1}
            value={String(usageBudgetUsd)}
            aria-describedby="settings-usage-budget-helper"
            onChange={(e) => {
              const next = Number(e.target.value);
              settings.update({ usageBudgetUsd: Number.isFinite(next) && next > 0 ? next : 0 });
            }}
            className="w-32"
          />
          <p id="settings-usage-budget-helper" className="text-xs text-subtle-foreground">
            0 disables the budget meter. The meter compares this month’s estimated API cost.
          </p>
        </FormRow>
      </>
    ),
    privacy: (
      <>
        <SettingsSectionHeader title="Privacy" scope="machine" />
        <ToggleRow
          id="settings-telemetry"
          label="Send crash & error reports to Sentry"
          helper="Applies immediately in the app; native crash reporting needs a restart to pick up changes."
          checked={settings.telemetryEnabled}
          onChange={(v) => settings.update({ telemetryEnabled: v })}
        />
      </>
    ),
    notifications: (
      <>
        <ToggleRow
          id="notif-enabled"
          label="Enable notifications"
          helper="The notification center always records when an agent needs you, finishes or exits. These settings control how Atelier gets your attention."
          checked={n.enabled}
          modified={n.enabled !== DEFAULT_NOTIFICATIONS_ENABLED}
          onReset={() => set({ enabled: DEFAULT_NOTIFICATIONS_ENABLED })}
          onChange={(v) => set({ enabled: v })}
        />
        <fieldset className="m-0 flex flex-col gap-4 border-t-0 border-r-0 border-b-0 border-l border-border/40 p-0 pl-4">
          <Eyebrow as="legend" tone="field">Notify me when</Eyebrow>
          <ToggleRow id="notif-blocked" label="Agent needs you" checked={n.onBlocked} disabled={!n.enabled} onChange={(v) => set({ onBlocked: v })} />
          <ToggleRow id="notif-done" label="Agent finishes a task" checked={n.onDone} disabled={!n.enabled} onChange={(v) => set({ onDone: v })} />
          <ToggleRow id="notif-exited" label="Agent exits" checked={n.onExited} disabled={!n.enabled} onChange={(v) => set({ onExited: v })} />
        </fieldset>
        <fieldset className="m-0 flex flex-col gap-4 border-t-0 border-r-0 border-b-0 border-l border-border/40 p-0 pl-4">
          <Eyebrow as="legend" tone="field">Delivery</Eyebrow>
          <ToggleRow id="notif-toast" label="In-app toast" checked={n.toast} disabled={!n.enabled} onChange={(v) => set({ toast: v })} />
          <ToggleRow id="notif-system" label="System notification" checked={n.system} disabled={!n.enabled} onChange={(v) => set({ system: v })} />
          <div className="border-t-0 border-r-0 border-b-0 border-l border-border/40 pl-4">
            <ToggleRow id="notif-system-unfocused" label="Only when window unfocused" checked={n.systemOnlyWhenUnfocused} disabled={!n.enabled || !n.system} onChange={(v) => set({ systemOnlyWhenUnfocused: v })} />
          </div>
          <ToggleRow id="notif-sound" label="Play sound" checked={n.sound} disabled={!n.enabled} onChange={(v) => set({ sound: v })} />
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="xs"
                onClick={() => void notificationPermission.sendTest()}
                disabled={notificationPermission.sending || notificationPermission.state === "checking"}
              >
                Send test notification
              </Button>
              <span className="font-mono text-xs text-subtle-foreground">
                {notificationPermission.state === "checking" && "Checking OS permission…"}
                {notificationPermission.state === "granted" && "Allowed by your OS."}
                {notificationPermission.state === "denied" && "Blocked by your OS."}
                {notificationPermission.state === "unavailable" && "Permission state unavailable."}
              </span>
            </div>
            {notificationPermission.state === "denied" && (
              <p role="status" className="font-mono text-xs text-destructive">
                System notifications are blocked. Allow Atelier in your OS notification settings to receive them.
              </p>
            )}
            {notificationPermission.state === "unavailable" && (
              <p role="status" className="font-mono text-xs text-subtle-foreground">
                Atelier couldn&apos;t read the OS notification permission on this platform.
              </p>
            )}
          </div>
        </fieldset>
      </>
    ),
    keyboard: (
      <>
        <p className="font-mono text-xs text-subtle-foreground">
          Use Change to remap a shortcut; Esc cancels.
        </p>
        <ShortcutList
          groups={shortcutGroups}
          overrides={settings.shortcutOverrides ?? {}}
          onChange={(id, chord) => {
            const next = { ...(settings.shortcutOverrides ?? {}) };
            if (chord) next[id] = chord;
            else delete next[id];
            void settings.update({ shortcutOverrides: next });
          }}
        />
      </>
    ),
    about: (
      <>
        <AboutDiagnostics />
        <AboutUpdates />
        <ChangelogPanel />
      </>
    ),
  };

  const renderSections = (sections: readonly SettingsSection[]) =>
    sections.map((section) => (
      <section
        key={section.id}
        className="flex flex-col gap-5 border-t border-border/40 pt-6 first-of-type:border-t-0 first-of-type:pt-0"
      >
        {sectionContent[section.id]}
      </section>
    ));

  return (
    // Not itself interactive — stops an Escape pressed inside a field from
    // bubbling up to useEscapeToClose and leaving Settings. The empty search
    // box is the exception, so Escape there still closes.
    <PageFrame
      onBack={onClose}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.target === searchRef.current) return;
        if (isTypingTarget(e.target instanceof Element ? e.target : null)) e.stopPropagation();
      }}
    >
      <div className="flex w-full max-w-4xl flex-col gap-6">
        <PageHeader
          eyebrow="Settings"
          title="Settings"
          titleRef={headingRef}
          titleTabIndex={-1}
          meta="Changes apply immediately."
          actions={
            <div className="relative w-64">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle-foreground"
                aria-hidden="true"
              />
              <Input
                ref={searchRef}
                id="settings-search"
                type="search"
                aria-label="Search settings"
                placeholder="Search settings"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || query === "") return;
                  e.stopPropagation();
                  setQuery("");
                }}
                className="pl-8"
              />
            </div>
          }
        />

        <Tabs
          value={searching ? "" : validActiveTab}
          // Automatic activation would switch tabs (and clear the search) as
          // soon as Tab moves focus from the search box onto a trigger.
          activationMode={searching ? "manual" : "automatic"}
          onValueChange={(tab) => { setQuery(""); onTabChange(tab); }}
          orientation="vertical"
          className="w-full gap-10"
        >
          <TabsList variant="line" className="w-40 shrink-0">
            {SETTINGS_TAB_GROUPS.map((group, index) => (
              <div
                key={group.id}
                role="presentation"
                className={cn(
                  "flex w-full flex-col gap-1",
                  index > 0 && "mt-1 border-t border-border/40 pt-2",
                )}
              >
                <Eyebrow
                  tone="section"
                  data-settings-group={group.id}
                  className="px-1.5 text-micro tracking-[0.14em]"
                >
                  {group.label}
                </Eyebrow>
                {group.tabs.map(({ id, label, icon: Icon }) => (
                  <TabsTrigger key={id} value={id} className="gap-2">
                    <Icon className="size-3.5" />
                    {label}
                  </TabsTrigger>
                ))}
              </div>
            ))}
          </TabsList>

          <div className="min-h-[20rem] min-w-0 flex-1">
            {searching ? (
              <div className="flex flex-col gap-10">
                {matchingSections.length === 0 && (
                  <p className="font-mono text-xs text-subtle-foreground">No settings match “{query.trim()}”.</p>
                )}
                {SETTINGS_TABS.map((tab) => {
                  const sections = matchingSections.filter((s) => s.tab === tab.id);
                  if (sections.length === 0) return null;
                  return (
                    <div key={tab.id} className="flex flex-col gap-5">
                      <Eyebrow tone="section">{tab.label}</Eyebrow>
                      {renderSections(sections)}
                    </div>
                  );
                })}
              </div>
            ) : (
              SETTINGS_TABS.map((tab) => (
                <TabsContent key={tab.id} value={tab.id} className="flex flex-col gap-6">
                  {renderSections(SETTINGS_SECTIONS.filter((s) => s.tab === tab.id))}
                </TabsContent>
              ))
            )}
          </div>
        </Tabs>
      </div>
    </PageFrame>
  );
}
