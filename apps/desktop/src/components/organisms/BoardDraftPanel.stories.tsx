import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { Connection, Ticket } from "@atelier/shared";
import type { BackendClient } from "@/lib/backendClient";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { BoardDraftPanel } from "./BoardDraftPanel";

const connections: Connection[] = [
  { id: "conn1", name: "My GitLab", provider: "gitlab", baseUrl: "https://gitlab.example.com", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
  { id: "conn2", name: "Company Jira", provider: "jira", baseUrl: "https://myorg.atlassian.net", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
];

const placeholderTicket: Ticket = {
  id: "1/1",
  key: "grp#1",
  title: "Placeholder ticket",
  description: "",
  status: "opened",
  url: "https://gitlab.example.com/issues/1",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  comments: [],
};

function makeFakeClient(overrides: Partial<BackendClient> = {}): BackendClient {
  return {
    getConnections: fn(async () => connections),
    listTickets: fn(async () => ({ tickets: [] as Ticket[], nextPageToken: undefined, isLast: true })),
    getTicket: fn(async () => placeholderTicket),
    ...overrides,
  } as unknown as BackendClient;
}

const meta = {
  title: "Organisms/BoardDraftPanel",
  component: BoardDraftPanel,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      useBackend.setState({ client: makeFakeClient() });
      useWorkspaces.setState({ workspaces: [] });
      return (
        <div className="h-[600px] w-full border border-border">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof BoardDraftPanel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoConnections: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({ client: makeFakeClient({ getConnections: fn(async () => []) }) });
      return <Story />;
    },
  ],
};

export const LoadError: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: makeFakeClient({ getConnections: fn(async () => Promise.reject(new Error("offline"))) }),
      });
      return <Story />;
    },
  ],
};
