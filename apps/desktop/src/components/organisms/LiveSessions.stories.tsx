import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { HOME_CONTENT_WIDTH as W, withContentWidth as framed } from "@/test/storybookContentWidth";
import { LiveSessions } from "./LiveSessions";
import { SAMPLE_LIVE_SESSIONS, makeLiveSession } from "@/test/liveSessionFixtures";
import { sortLiveSessions, type LiveSession } from "@/lib/liveSessions";

const MANY: LiveSession[] = sortLiveSessions([
  ...SAMPLE_LIVE_SESSIONS,
  makeLiveSession({ key: "schema-migrate", status: "blocked", sessionName: "schema-migrate", workspaceName: "db-v4", projectName: "cistern", attention: { id: "prompt-1", complete: true, tool: "Bash", command: "sqlx migrate run", options: [], summary: "s", capturedAt: 0 }, waitingMs: 65_000, turnMs: null }),
  makeLiveSession({ key: "flaky-e2e", sessionName: "flaky-e2e", workspaceName: "ci", projectName: "foundry", machine: "forge", turnMs: 70_000 }),
  makeLiveSession({ key: "i18n-pass", sessionName: "i18n-pass", workspaceName: "web", projectName: "vigil", machine: "studio-mac", accountLabel: "personal", turnMs: 40_000 }),
  makeLiveSession({ key: "rust-bump", sessionName: "rust-bump", workspaceName: "deps", machine: "forge", turnMs: 12_000, background: ["shell"] }),
  makeLiveSession({ key: "bench-pty", status: "done", sessionName: "bench-pty", workspaceName: "perf", machine: "forge", turnMs: null, lastTurnMs: 95_000 }),
  ...Array.from({ length: 10 }, (_, i) =>
    makeLiveSession({ key: `idle-${i}`, status: "idle", sessionName: `idle-${i + 1}`, workspaceName: "backlog", projectName: "foundry", machine: i % 2 ? "forge" : "This machine", turnMs: null }),
  ),
]);

const ALL_IDLE = SAMPLE_LIVE_SESSIONS.slice(0, 5).map((s) => ({ ...s, status: "idle" as const, attention: undefined, waitingMs: null, turnMs: null }));

const meta = {
  title: "Organisms/LiveSessions",
  component: LiveSessions,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    sessions: sortLiveSessions(SAMPLE_LIVE_SESSIONS),
    onOpenMachines: fn(),
    onOpenAttentionQueue: fn(),
    onOpenSession: fn(),
    onAnswer: fn(),
    onInterrupt: fn(),
    onKill: fn(),
    onRetryMachine: fn(),
  },
} satisfies Meta<typeof LiveSessions>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Window1440: Story = { decorators: [framed(W.window1440)] };

export const Window1100Compact: Story = { args: { compact: true }, decorators: [framed(W.window1100)] };

export const Window1920LeftColumn: Story = { decorators: [framed(W.window1920Left)] };

export const NothingRunning: Story = { args: { sessions: [] }, decorators: [framed(W.window1440)] };

export const AllIdle: Story = { args: { sessions: ALL_IDLE }, decorators: [framed(W.window1440)] };

export const ManySessionsOneMachineDown: Story = {
  args: { sessions: MANY, unreachable: [{ host: "nas", reason: "SSH timed out" }] },
  decorators: [framed(W.window1440)],
};

export const ManySessionsCompact: Story = {
  args: { sessions: MANY, compact: true, unreachable: [{ host: "nas", reason: "SSH timed out" }] },
  decorators: [framed(W.window1100)],
};
