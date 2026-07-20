import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import type { Ticket } from "@atelier/shared";
import { TicketDetail } from "./TicketDetail";

const baseTicket: Ticket = {
  id: "1/2",
  key: "grp#2",
  title: "Fix the flaky terminal resize test",
  description: "**Repro:** run the desktop unit suite locally and watch `Terminal.test.tsx` fail intermittently.",
  status: "opened",
  url: "https://gitlab.example/issues/2",
  assignee: "alice",
  author: "bob",
  milestone: "v1.3.0",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-10T00:00:00.000Z",
  labels: ["bug", "p1"],
  parent: { id: "1/1", key: "grp#1", title: "Stabilize CI" },
  children: [
    { id: "1/3", key: "grp#3", title: "Add throttle to resize handler" },
    { id: "1/4", key: "grp#4", title: "Cover with a regression test" },
  ],
  comments: [],
};

const meta = {
  title: "Organisms/TicketDetail",
  component: TicketDetail,
  tags: ["autodocs"],
  args: { ticket: baseTicket, onSelectRef: fn() },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="h-[600px] w-[420px] border border-border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof TicketDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Minimal: Story = {
  args: {
    ticket: {
      id: "1/9",
      key: "grp#9",
      title: "Untitled ticket with no metadata",
      description: "",
      status: "opened",
      url: "not-a-valid-url",
      assignee: null,
      labels: [],
      parent: undefined,
      children: [],
      comments: [],
    },
  },
};

export const WithoutParentOrChildren: Story = {
  args: { ticket: { ...baseTicket, parent: undefined, children: [] } },
};
