import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { SkillDetail } from "./SkillDetail";

const meta = {
  title: "Organisms/SkillDetail",
  component: SkillDetail,
  tags: ["autodocs"],
  args: {
    serverAvailable: true,
    onBack: fn(),
    onInstall: fn(),
    onUpdate: fn(),
    onUpload: fn(),
  },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="w-80 border border-border">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SkillDetail>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NeedsUpdate: Story = {
  args: {
    skill: {
      name: "pdf-tools",
      description: "Read, write, and manipulate PDF documents.",
      server: { present: true, hash: "h1" },
      user: undefined,
      project: { present: true, hash: "h2" },
      badge: "update",
    },
  },
};

export const LocalOnly: Story = {
  args: {
    skill: {
      name: "brainstorming",
      description: "Explore ideas before implementation.",
      server: undefined,
      user: { present: true, hash: "h" },
      project: undefined,
      badge: "local",
    },
  },
};

export const NotInstalled: Story = {
  args: {
    skill: {
      name: "deep-research",
      description: "Fan-out research with cited sources.",
      server: { present: true, hash: "h1" },
      user: undefined,
      project: undefined,
      badge: "available",
    },
  },
};

export const NoServer: Story = {
  args: {
    serverAvailable: false,
    skill: {
      name: "brainstorming",
      description: "Explore ideas before implementation.",
      server: undefined,
      user: { present: true, hash: "h" },
      project: undefined,
      badge: "local",
    },
  },
};
