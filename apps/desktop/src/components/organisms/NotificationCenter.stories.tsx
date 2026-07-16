import type { Meta, StoryObj } from "@storybook/react-vite";
import { NotificationCenter } from "./NotificationCenter";
import { useNotifications, type NotificationEvent } from "@/store/notifications";
import { useWorkspaces } from "@/store/workspaces";
import { makeWorkspace } from "@/lib/storybookFixtures";

function makeEvent(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    id: "e1",
    type: "blocked",
    workspaceId: "w1",
    paneId: "s1",
    message: "Needs your input",
    timestamp: Date.now() - 60_000,
    read: false,
    ...overrides,
  };
}

const meta = {
  title: "Organisms/NotificationCenter",
  component: NotificationCenter,
  tags: ["autodocs"],
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [makeWorkspace({ id: "w1", name: "atelier-ai" }), makeWorkspace({ id: "w2", name: "docbrain" })],
      });
      return <Story />;
    },
  ],
} satisfies Meta<typeof NotificationCenter>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {
  decorators: [
    (Story) => {
      useNotifications.setState({ events: [] });
      return <Story />;
    },
  ],
};

export const WithNotifications: Story = {
  decorators: [
    (Story) => {
      useNotifications.setState({
        events: [
          makeEvent({ id: "e1", workspaceId: "w1", type: "blocked", message: "Needs your input", read: false }),
          makeEvent({ id: "e2", workspaceId: "w1", type: "done", message: "Task finished", read: false }),
          makeEvent({ id: "e3", workspaceId: "w2", type: "exited", message: "Session exited", read: true }),
        ],
      });
      return <Story />;
    },
  ],
};
