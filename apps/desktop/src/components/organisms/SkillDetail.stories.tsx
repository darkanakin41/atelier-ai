import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { SkillDetail } from "./SkillDetail";

const meta = {
  title: "Organisms/SkillDetail",
  component: SkillDetail,
  tags: ["autodocs"],
  args: {
    canOpenLocally: true,
    onBack: fn(),
    onOpenInEditor: fn(),
    onRevealInFolder: fn(),
    onInsertIntoTerminal: fn(),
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

export const ProjectScope: Story = {
  args: {
    scope: "project",
    content: "# pdf-tools\n\nRead, write, and manipulate PDF documents.",
    contentStatus: "done",
    skill: {
      name: "pdf-tools",
      description: "Read, write, and manipulate PDF documents.",
      user: undefined,
      project: { present: true, hash: "h2" },
      badge: "local",
    },
  },
};

export const UserScope: Story = {
  args: {
    scope: "user",
    content: "# brainstorming\n\nExplore ideas before implementation.",
    contentStatus: "done",
    skill: {
      name: "brainstorming",
      description: "Explore ideas before implementation.",
      user: { present: true, hash: "h" },
      project: undefined,
      badge: "local",
    },
  },
};

export const RemoteWorkspace: Story = {
  args: {
    canOpenLocally: false,
    scope: "project",
    content: "",
    contentStatus: "loading",
    skill: {
      name: "deep-research",
      description: "Fan-out research with cited sources.",
      user: undefined,
      project: { present: true, hash: "h1" },
      badge: "local",
    },
  },
};
