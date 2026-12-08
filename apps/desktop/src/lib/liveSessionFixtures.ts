import type { LiveSession } from "@/lib/liveSessions";
import type { ResumeItem } from "@/lib/resumeItems";

// Sample data for tests and Storybook only; never shown in the app.

export function makeLiveSession(overrides: Partial<LiveSession> = {}): LiveSession {
  const key = overrides.key ?? "ws1:s1";
  return {
    key,
    workspaceId: "ws1",
    sessionId: key,
    status: "working",
    sessionName: "dashboard-rework",
    workspaceName: "home-v3",
    projectName: "atelier-ai",
    machine: "This machine",
    agentLabel: "Claude Code",
    accountLabel: "work",
    waitingMs: null,
    turnMs: 134_000,
    lastTurnMs: null,
    runMs: 2_880_000,
    usage: { kind: "known", cost: "$1.88", tokens: "96.0K", contextPct: 38, windowPct: 41 },
    background: [],
    scheduled: false,
    ...overrides,
  };
}

export const SAMPLE_LIVE_SESSIONS: LiveSession[] = [
  makeLiveSession({
    key: "fix-updater",
    status: "blocked",
    sessionName: "fix-updater",
    workspaceName: "updater-flush",
    machine: "forge",
    attention: { tool: "Bash", command: "pnpm check:rust", options: [], summary: "Allow Bash", capturedAt: 0 },
    waitingMs: 252_000,
    turnMs: null,
    runMs: 4_320_000,
    usage: { kind: "known", cost: "$3.41", tokens: "182.0K", contextPct: 64, windowPct: 41 },
  }),
  makeLiveSession({
    key: "argocd-sync",
    status: "blocked",
    sessionName: "argocd-sync",
    workspaceName: "gitops-main",
    projectName: "homelab-gitops",
    accountLabel: "personal",
    attention: { tool: "Edit", command: "charts/vigil/values.yaml", options: [], summary: "Allow Edit", capturedAt: 0 },
    waitingMs: 38_000,
    turnMs: null,
    runMs: 1_320_000,
    usage: { kind: "known", cost: "$0.62", tokens: "41.0K", contextPct: 21, windowPct: 12 },
  }),
  makeLiveSession({ key: "dashboard-rework", background: ["subagent"] }),
  makeLiveSession({
    key: "ingest-retry",
    sessionName: "ingest-retry",
    workspaceName: "ingest",
    projectName: "cistern",
    machine: "forge",
    turnMs: 51_000,
    runMs: 6_000_000,
    background: ["shell", "monitor"],
    usage: { kind: "known", cost: "$4.70", tokens: "240.0K", contextPct: 84, windowPct: 78 },
  }),
  makeLiveSession({
    key: "alert-rules",
    sessionName: "alert-rules",
    workspaceName: "rules",
    projectName: "vigil",
    machine: "studio-mac",
    agentLabel: "OpenCode",
    accountLabel: "default",
    turnMs: null,
    runMs: null,
    usage: { kind: "unsupported", agentLabel: "OpenCode" },
  }),
  makeLiveSession({
    key: "changelog-sync",
    status: "done",
    sessionName: "changelog-sync",
    workspaceName: "release",
    turnMs: null,
    lastTurnMs: 214_000,
    runMs: 840_000,
    usage: { kind: "known", cost: "$0.31", tokens: "22.0K", contextPct: 9, windowPct: 41 },
  }),
  makeLiveSession({
    key: "e2e-nightly",
    status: "idle",
    sessionName: "e2e-nightly",
    workspaceName: "nightly",
    projectName: "foundry",
    machine: "forge",
    turnMs: null,
    runMs: 11_100_000,
    scheduled: true,
    background: ["monitor"],
    usage: { kind: "known", cost: "$0.94", tokens: "58.0K", contextPct: 27, windowPct: 41 },
  }),
  makeLiveSession({
    key: "renovate-batch",
    status: "idle",
    sessionName: "renovate-batch",
    workspaceName: "deps",
    projectName: "homelab-gitops",
    machine: "studio-mac",
    accountLabel: "personal",
    turnMs: null,
    runMs: 9_000_000,
    usage: { kind: "pending" },
  }),
];

const DAY = 86_400_000;

export function makeResumeItem(overrides: Partial<ResumeItem> = {}): ResumeItem {
  const id = overrides.id ?? "w1";
  const kind = overrides.kind ?? "workspace";
  return {
    key: `${kind}:${id}`,
    kind,
    id,
    name: "api-gateway",
    projectName: "cistern",
    machine: "forge",
    detail: "Claude Code",
    lastAt: Date.now() - 2 * 3_600_000,
    ...overrides,
  };
}

export function sampleResumeItems(now = Date.now()): ResumeItem[] {
  return [
    makeResumeItem({ id: "api-gateway", lastAt: now - 2 * 3_600_000 }),
    makeResumeItem({ id: "docs-refresh", name: "docs-refresh", projectName: "atelier-ai", machine: "This machine", lastAt: now - DAY }),
    makeResumeItem({ id: "pr-733", kind: "closed", name: "pr-733-review", projectName: "vigil", machine: "studio-mac", lastAt: now - DAY - 3_600_000 }),
    makeResumeItem({ id: "foundry", kind: "project", name: "foundry", projectName: undefined, detail: "4 workspaces", lastAt: now - 2 * DAY }),
    makeResumeItem({ id: "sentry-intake", name: "sentry-intake", projectName: "foundry", lastAt: now - 3 * DAY }),
    makeResumeItem({ id: "release-2.45", kind: "closed", name: "release-2.45", projectName: "atelier-ai", machine: "This machine", lastAt: now - 3 * DAY - 1 }),
    makeResumeItem({ id: "k8s-upgrade", name: "k8s-upgrade", projectName: "homelab-gitops", machine: "This machine", lastAt: now - 5 * DAY }),
    makeResumeItem({ id: "vigil", kind: "project", name: "vigil", projectName: undefined, machine: "studio-mac", detail: "2 workspaces", lastAt: now - 7 * DAY }),
    makeResumeItem({ id: "perf-budget", name: "perf-budget", projectName: "atelier-ai", machine: "This machine", lastAt: now - 8 * DAY }),
    makeResumeItem({ id: "empty", kind: "project", name: "scratch", projectName: undefined, machine: "This machine", detail: "0 workspaces", lastAt: now - 9 * DAY }),
  ];
}
