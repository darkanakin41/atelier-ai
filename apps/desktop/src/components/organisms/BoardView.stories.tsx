import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { Connection, ListTicketsResponse, Ticket } from "@atelier/shared";
import type { BackendClient } from "@/lib/backendClient";
import { useBackend } from "@/store/backend";
import { useWorkspaces } from "@/store/workspaces";
import { BoardView } from "./BoardView";

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "1/2",
  key: "grp#2",
  title: "Fix the flaky terminal resize test",
  description: "Repro steps in the linked issue.",
  status: "opened",
  url: "https://gitlab.example/issues/2",
  assignee: "alice",
  labels: ["bug"],
  parent: undefined,
  children: [],
  comments: [],
  ...over,
});

const tickets: Ticket[] = [
  ticket(),
  ticket({ id: "1/3", key: "grp#3", title: "Add throttle to resize handler", status: "closed", labels: ["p1"] }),
  ticket({ id: "1/4", key: "grp#4", title: "Cover with a regression test", assignee: null, labels: [] }),
];

function makeFakeClient(overrides: Partial<BackendClient> = {}): BackendClient {
  return {
    listTickets: fn(async () => ({ tickets, nextPageToken: undefined, isLast: true })),
    getTicket: fn(async (_connectionId: string, id: string) =>
      tickets.find((t) => t.id === id) ?? tickets[0],
    ),
    getConnections: fn(async () => []),
    ...overrides,
  } as unknown as BackendClient;
}

const meta = {
  title: "Organisms/BoardView",
  component: BoardView,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      useBackend.setState({ client: makeFakeClient() });
      useWorkspaces.setState({
        workspaces: [
          {
            id: "ws1",
            type: "board",
            name: "Board",
            folder: "",
            agentId: "claude",
            board: { connectionId: "conn1", provider: "gitlab", query: { projectId: "7" } },
            createdAt: Date.now(),
            sessionCount: 0,
          },
        ],
      });
      return (
        <div className="h-[600px] w-full border border-border">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof BoardView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { workspaceId: "ws1", mode: "saved" },
};

export const JiraProvider: Story = {
  decorators: [
    (Story) => {
      useWorkspaces.setState({
        workspaces: [
          {
            id: "ws-jira",
            type: "board",
            name: "Jira Board",
            folder: "",
            agentId: "claude",
            board: { connectionId: "conn1", provider: "jira", query: { project: "FOO" } },
            createdAt: Date.now(),
            sessionCount: 0,
          },
        ],
      });
      return <Story />;
    },
  ],
  args: { workspaceId: "ws-jira", mode: "saved" },
};

export const DraftMode: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: makeFakeClient({
          getConnections: fn(async (): Promise<Connection[]> => [
            { id: "conn9", provider: "gitlab", name: "My GitLab", baseUrl: "https://gitlab.example", createdAt: "", updatedAt: "" },
          ]),
        }),
      });
      return <Story />;
    },
  ],
  args: { workspaceId: "draft", mode: "draft", initialConnectionId: "conn9" },
};

export const LoadingTickets: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: makeFakeClient({ listTickets: fn(() => new Promise<ListTicketsResponse>(() => {})) }),
      });
      return <Story />;
    },
  ],
  args: { workspaceId: "ws1", mode: "saved" },
};

export const EmptyTickets: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: makeFakeClient({ listTickets: fn(async () => ({ tickets: [], nextPageToken: undefined, isLast: true })) }),
      });
      return <Story />;
    },
  ],
  args: { workspaceId: "ws1", mode: "saved" },
};
