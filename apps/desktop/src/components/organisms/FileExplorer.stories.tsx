import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { FileExplorer } from "./FileExplorer";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";

const ROOT_ENTRIES = [
  { name: "src", is_dir: true },
  { name: "notes.md", is_dir: false },
  { name: "index.ts", is_dir: false },
  { name: "package.json", is_dir: false },
];

const NESTED_ENTRIES = [
  { name: "components", is_dir: true },
  { name: "index.ts", is_dir: false },
];

const meta = {
  title: "Organisms/FileExplorer",
  component: FileExplorer,
  tags: ["autodocs"],
  args: {
    folder: "/home/user/project",
    currentPath: [],
    onNavigate: fn(),
    onFileSelect: fn(),
  },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      mockTauriInvoke({ local_read_dir: () => ROOT_ENTRIES });
      return (
        <div className="h-96 w-72 border border-border">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof FileExplorer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithRecentFiles: Story = {
  args: {
    recentFiles: [
      { name: "notes.md", path: "/home/user/project/notes.md" },
      { name: "index.ts", path: "/home/user/project/index.ts" },
    ],
    selectedPath: "/home/user/project/notes.md",
  },
};

export const NestedFolder: Story = {
  args: { currentPath: ["src", "components"] },
  decorators: [
    (Story) => {
      mockTauriInvoke({ local_read_dir: () => NESTED_ENTRIES });
      return <Story />;
    },
  ],
};
