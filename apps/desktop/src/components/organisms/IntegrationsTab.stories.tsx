import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { IntegrationsTab } from "./IntegrationsTab";
import { useBackend } from "@/store/backend";
import type { Connection } from "@atelier/shared";

const connections: Connection[] = [
  {
    id: "c1",
    name: "Work GitLab",
    provider: "gitlab",
    baseUrl: "https://gitlab.example.com",
    createdAt: "2026-06-08T00:00:00.000Z",
    updatedAt: "2026-06-08T00:00:00.000Z",
  },
  {
    id: "c2",
    name: "Team Jira",
    provider: "jira",
    baseUrl: "https://myorg.atlassian.net",
    createdAt: "2026-06-10T00:00:00.000Z",
    updatedAt: "2026-06-10T00:00:00.000Z",
  },
];

const meta = {
  title: "Organisms/IntegrationsTab",
  component: IntegrationsTab,
  tags: ["autodocs"],
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-[28rem]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof IntegrationsTab>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: {
          getConnections: fn().mockResolvedValue(connections),
          createConnection: fn().mockResolvedValue(connections[0]),
          deleteConnection: fn().mockResolvedValue(undefined),
          testConnection: fn().mockResolvedValue({ ok: true }),
        } as unknown as ReturnType<typeof useBackend.getState>["client"],
      });
      return <Story />;
    },
  ],
};

export const Empty: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: {
          getConnections: fn().mockResolvedValue([]),
          createConnection: fn().mockResolvedValue(connections[0]),
          deleteConnection: fn().mockResolvedValue(undefined),
          testConnection: fn().mockResolvedValue({ ok: true }),
        } as unknown as ReturnType<typeof useBackend.getState>["client"],
      });
      return <Story />;
    },
  ],
};

export const LoadError: Story = {
  decorators: [
    (Story) => {
      useBackend.setState({
        client: {
          getConnections: fn().mockRejectedValue(new Error("boom")),
          createConnection: fn().mockResolvedValue(connections[0]),
          deleteConnection: fn().mockResolvedValue(undefined),
          testConnection: fn().mockResolvedValue({ ok: true }),
        } as unknown as ReturnType<typeof useBackend.getState>["client"],
      });
      return <Story />;
    },
  ],
};
