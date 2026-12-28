import type { ReactElement } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { Dashboard } from "./Dashboard";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";
import { useProjects, type Project } from "@/store/projects";
import { useWorkspaces, type Workspace, type WorkspaceSnapshot } from "@/store/workspaces";
import { useProjectChecks } from "@/store/projectChecks";
import { checkKey, type CheckResult } from "@/lib/projectCheck";
import { makeCheckRequest, makeCheckResult } from "@/test/checkFixtures";
import { useSessionStats } from "@/store/sessionStats";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";

// Sample data only. Home as it renders in the main area beside a 320px sidebar.

const NOW = Date.now();
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const PROJECTS: Project[] = [
  ["atelier", "atelier-ai"],
  ["cistern", "cistern"],
  ["vigil", "vigil", "studio-mac"],
  ["gitops", "homelab-gitops"],
  ["foundry", "foundry", "forge"],
  ["scratch", "scratch"],
].map(([id, name, host], i) => ({ id, name, host, folders: [], defaultAgentId: "claude", createdAt: NOW - (20 + i) * 86_400_000 }));

type Live = [workspace: string, project: string, host: string | undefined, name: string, status: Session["status"], extra?: Partial<Session>];

const LIVE: Live[] = [
  ["updater-flush", "atelier", "forge", "fix-updater", "blocked", { attention: { id: "prompt-1", complete: true, tool: "Bash", command: "pnpm check:rust", options: [], summary: "Allow Bash", capturedAt: NOW - 252_000 } }],
  ["gitops-main", "gitops", undefined, "argocd-sync", "blocked", { attention: { id: "prompt-1", complete: true, tool: "Edit", command: "charts/vigil/values.yaml", options: [], summary: "Allow Edit", capturedAt: NOW - 38_000 } }],
  ["home-v3", "atelier", undefined, "dashboard-rework", "working", { backgroundActivity: ["subagent"] }],
  ["ingest", "cistern", "forge", "ingest-retry", "working", { backgroundActivity: ["shell", "monitor"] }],
  ["release", "atelier", undefined, "changelog-sync", "done", { scrollbackId: "sb-release", finishedAt: NOW - 18 * MIN }],
  ["probe", "cistern", "forge", "retry-policy", "idle", { scrollbackId: "sb-probe", finishedAt: NOW - 120 * MIN }],
  ["nightly", "foundry", "forge", "e2e-nightly", "idle", { scheduled: true }],
  ["deps", "gitops", "studio-mac", "renovate-batch", "idle"],
];

function seed(live: Live[]) {
  const workspaces: Workspace[] = [];
  const layouts: Record<string, WorkspaceLayout> = {};
  const byId: Record<string, ReturnType<typeof sessionStats>> = {};
  live.forEach(([ws, projectId, remoteHost, name, status, extra], i) => {
    workspaces.push({ id: ws, type: "workbench", name: ws, folder: `/src/${ws}`, agentId: "claude", remoteHost, projectId, createdAt: NOW - 86_400_000, lastOpenedAt: NOW - i * MIN, sessionCount: 1 });
    const claudeSessionId = `c-${ws}`;
    layouts[ws] = { root: { id: ws, type: "leaf", session: { sessionId: `s-${ws}`, kind: "agent", status, name, claudeSessionId, ...extra } }, activeSessionId: `s-${ws}` };
    byId[claudeSessionId] = sessionStats(i);
  });
  const idle: [string, string, string | undefined, number][] = [
    ["api-gateway", "cistern", "forge", 2 * 60],
    ["docs-refresh", "atelier", undefined, 24 * 60],
    ["sentry-intake", "foundry", "forge", 3 * 24 * 60],
    ["k8s-upgrade", "gitops", undefined, 5 * 24 * 60],
  ];
  for (const [ws, projectId, remoteHost, minutesAgo] of idle) {
    workspaces.push({ id: ws, type: "workbench", name: ws, folder: `/src/${ws}`, agentId: "claude", remoteHost, projectId, createdAt: NOW - 30 * 86_400_000, lastOpenedAt: NOW - minutesAgo * MIN, sessionCount: 0 });
  }
  const history: WorkspaceSnapshot[] = [
    { id: "pr-733", type: "workbench", name: "pr-733-review", folder: "/src/vigil", agentId: "claude", remoteHost: "studio-mac", projectId: "vigil", lastOpenedAt: NOW - 25 * 60 * MIN },
    { id: "rel-245", type: "workbench", name: "release-2.45", folder: "/src/atelier", agentId: "claude", projectId: "atelier", lastOpenedAt: NOW - 3 * 24 * 60 * MIN },
  ];
  return { workspaces, layouts, byId, history };
}

const SAMPLE_FILE = {
  path: "CHANGELOG.md",
  status: "M",
  staged: false,
  hunks: [{ header: "@@ -1 +1,2 @@", lines: [{ origin: "+", content: "## 2.45", oldLineno: null, newLineno: 1 }] }],
};

function sessionStats(i: number) {
  return {
    startedAt: iso(NOW - (20 + i * 17) * MIN),
    lastPromptAt: iso(NOW - (1 + i) * 40_000),
    lastTurnDurationMs: 214_000,
    lastTurnEndedAt: iso(NOW - 30 * MIN),
    latestModel: "claude-sonnet-4-6",
    latestContextTokens: 30_000 + i * 15_000,
    days: [{ date: iso(NOW).slice(0, 10), model: "claude-sonnet-4-6", totals: { inputTokens: 40_000 + i * 20_000, outputTokens: 12_000, cacheReadTokens: 300_000, cacheCreationTokens: 20_000, messages: 10 }, sessionIds: [] }],
  };
}

function home(windowWidth: number, live: Live[] = LIVE, unreachableHost?: string) {
  return (Story: () => ReactElement) => {
    const { workspaces, layouts, byId, history } = seed(live);
    useProjects.setState({ projects: PROJECTS });
    useWorkspaces.setState({ workspaces, layouts, history, restorable: {} });
    useSessionStats.setState({ byId });
    useClaudeAccounts.setState({ profiles: {} });
    mockTauriInvoke({
      read_local_session_stats: () => ({ kind: "unchanged" }),
      read_remote_session_stats: () => ({ kind: "unchanged" }),
      read_local_rate_limits: () => ({ status: "available", fiveHour: { percent: 41, resetsAt: null }, sevenDay: null }),
      read_remote_rate_limits: () => ({ status: "available", fiveHour: { percent: 63, resetsAt: null }, sevenDay: null }),
      read_git_diff: () => ({ files: [SAMPLE_FILE], untrackedError: null }),
      read_remote_git_diff: () => ({ files: [], untrackedError: null }),
      read_remote_claude_account: (args) => {
        if (args?.host === unreachableHost) throw new Error("ssh: connect to host nas port 22: Operation timed out");
        return { status: "ok", email: null, organizationName: null, displayName: null };
      },
    });
    return (
      <div className="bg-background" style={{ width: windowWidth - 320, height: "100vh" }}>
        <Story />
      </div>
    );
  };
}

const meta = {
  title: "Organisms/Dashboard",
  component: Dashboard,
  parameters: { layout: "fullscreen" },
  args: {
    onClose: fn(),
    onOpenProject: fn(),
    onOpenFolder: fn(),
    onOpenRemoteFolder: fn(),
    onAddSshHost: fn(),
    onNewWorkspace: fn(),
    onOpenMachines: fn(),
    onCompare: fn(),
    onOpenAttentionQueue: fn(),
    onAnswerSession: fn(),
    onOpenFinished: fn(),
    onReviewFinished: fn(),
    onSetUpCheck: fn(),
    onFocusSidebar: fn(),
  },
} satisfies Meta<typeof Dashboard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Window1440: Story = { decorators: [home(1440)] };

export const Window1100: Story = { decorators: [home(1100)] };

export const Window1920: Story = { decorators: [home(1920)] };

const CHECKS: [name: string, project: string, host: string | undefined, result?: Partial<CheckResult>][] = [
  ["fix-checkout", "atelier", undefined, { result: "failed", exitCode: 1 }],
  ["billing-webhooks", "atelier", undefined, {}],
  ["search-index", "atelier", "buildbox"],
  ["react-20", "atelier", "buildbox"],
  ["api-docs", "atelier", undefined],
  ["late-edit", "atelier", undefined, { workState: "older" }],
  ["slow-tests", "atelier", undefined, { result: "timedOut", exitCode: null, durationMs: 600_000 }],
  ["no-pnpm", "atelier", undefined, { result: "notStarted", exitCode: null, durationMs: 0, message: "pnpm not found", output: "" }],
  ["far-away", "atelier", "buildbox", { result: "lost", exitCode: null }],
  ["drift", "gitops", undefined],
];

function withChecks(windowWidth: number) {
  const base = home(windowWidth, CHECKS.map(([ws, project, host], i) => [ws, project, host, ws, "done", { scrollbackId: `sb-${ws}`, finishedAt: NOW - i * 4 * MIN }] as Live));
  return (Story: () => ReactElement) => {
    const page = base(Story);
    const keyOf = (ws: string, host?: string) => checkKey({ host, folder: `/src/${ws}` });
    const run = (ws: string) => ({ ...makeCheckRequest({ host: "buildbox", folder: `/src/${ws}`, name: ws }), id: ws, key: keyOf(ws, "buildbox"), automatic: true });
    useProjects.setState({
      projects: PROJECTS.map((p) => (p.id === "atelier" ? { ...p, check: { command: "pnpm check", automatic: false, timeoutMinutes: 10 } } : p)),
    });
    useProjectChecks.setState({
      runs: [{ ...run("search-index"), startedAt: NOW - 41_000 }, run("react-20")],
      results: Object.fromEntries(CHECKS.flatMap(([ws, , host, result]) => (result ? [[keyOf(ws, host), makeCheckResult(result)]] : []))),
      workStates: { [keyOf("late-edit")]: "newer" },
      refreshWorkState: async () => {},
    });
    return page;
  };
}

export const Checks1440: Story = { decorators: [withChecks(1440)] };

export const Checks1100: Story = { decorators: [withChecks(1100)] };

export const NothingRunning: Story = { decorators: [home(1440, [])] };

export const AllIdle: Story = {
  decorators: [home(1440, LIVE.slice(0, 5).map(([ws, p, h, n]) => [ws, p, h, n, "idle"] as Live))],
};

export const ManySessionsMachineDown: Story = {
  decorators: [
    home(
      1440,
      [
        ...LIVE,
        ...Array.from({ length: 12 }, (_, i): Live => [`ws-${i}`, "foundry", i % 3 === 0 ? "nas" : "forge", `batch-${i + 1}`, i < 3 ? "working" : "idle"]),
      ],
      "nas",
    ),
  ],
};
