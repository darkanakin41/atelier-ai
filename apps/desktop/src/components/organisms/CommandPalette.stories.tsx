import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { CommandPalette } from "./CommandPalette";
import { useWorkspaces, type WorkspaceSnapshot } from "@/store/workspaces";
import { makeWorkspace } from "@/lib/storybookFixtures";

function makeSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    id: "snap-1",
    type: "workbench",
    name: "old-project",
    folder: "/home/user/old-project",
    agentId: "claude",
    lastOpenedAt: 1000,
    ...overrides,
  };
}

const meta = {
  title: "Organisms/CommandPalette",
  component: CommandPalette,
  tags: ["autodocs"],
  args: {
    open: true,
    onClose: fn(),
    onSelectWorkspace: fn(),
    onOpenDashboard: fn(),
    onOpenAttentionQueue: fn(),
    onOpenMachines: fn(),
    onOpenCompare: fn(),
    onFinishWorktree: fn(),
    onOpenUsage: fn(),
    onOpenSettings: fn(),
    onShowShortcuts: fn(),
    onNewWorkspace: fn(),
    sessionActionsEnabled: true,
    hasFocusedSession: true,
    onNewTerminalSession: fn(),
    onNewAgentSession: fn(),
    onSplitHorizontal: fn(),
    onSplitVertical: fn(),
    onSplitHorizontalTerminal: fn(),
    onSplitVerticalTerminal: fn(),
    onCloseFocusedPane: fn(),
    onReorganizeLayout: fn(),
    canReorganizeLayout: true,
    blockedSessionCount: 0,
    onGoToNextBlocked: fn(),
  },
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [
          makeWorkspace({ id: "ws-1", name: "atelier-ai", folder: "/home/user/atelier-ai" }),
          makeWorkspace({ id: "ws-2", name: "docbrain", folder: "/home/user/docbrain" }),
        ],
        layouts: { "ws-1": { root: null, activeSessionId: "s1" } },
        history: [makeSnapshot({ id: "snap-1", name: "old-project" })],
        create: fn().mockResolvedValue("new-ws-id"),
        open: fn(),
      });
      return <Story />;
    },
  ],
} satisfies Meta<typeof CommandPalette>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Empty: Story = {
  decorators: [
    (Story) => {
      useWorkspaces.setState({ workspaces: [], layouts: {}, history: [] });
      return <Story />;
    },
  ],
};

export const NoSessionActions: Story = {
  args: { sessionActionsEnabled: false, hasFocusedSession: false },
};

export const NeedsYou: Story = {
  args: { blockedSessionCount: 2 },
};
