import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { Ticket } from "@atelier/shared";
import { SendToAgentDialog } from "./SendToAgentDialog";
import { useWorkspaces } from "@/store/workspaces";
import { useAgentAvailability } from "@/store/agentAvailability";
import { makeWorkspace } from "@/lib/storybookFixtures";

const ticket: Ticket = {
  id: "1/2",
  key: "ATL-2",
  title: "Add retry logic to the sync worker",
  description: "desc",
  status: "opened",
  url: "https://example.com/ATL-2",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  comments: [],
};

const meta = {
  title: "Organisms/SendToAgentDialog",
  component: SendToAgentDialog,
  tags: ["autodocs"],
  args: { ticket, connectionId: "conn1", provider: "gitlab", open: true, onOpenChange: fn() },
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [
          makeWorkspace({ id: "wb1", name: "atelier-ai" }),
          makeWorkspace({ id: "wb2", name: "docbrain" }),
        ],
        sendTicketToAgent: fn().mockResolvedValue(undefined),
      });
      useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
      return <Story />;
    },
  ],
} satisfies Meta<typeof SendToAgentDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoWorkbenches: Story = {
  decorators: [
    (Story) => {
      useWorkspaces.setState({ workspaces: [] });
      return <Story />;
    },
  ],
};
