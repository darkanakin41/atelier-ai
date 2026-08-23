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

const SRC_ENTRIES = [
  { name: "components", is_dir: true },
  { name: "index.ts", is_dir: false },
];

const COMPONENTS_ENTRIES = [
  { name: "Foo.tsx", is_dir: false },
];

function readDir(args?: Record<string, unknown>) {
  switch (args?.folder) {
    case "/home/user/project/src":
      return SRC_ENTRIES;
    case "/home/user/project/src/components":
      return COMPONENTS_ENTRIES;
    default:
      return ROOT_ENTRIES;
  }
}

const meta = {
  title: "Organisms/FileExplorer",
  component: FileExplorer,
  tags: ["autodocs"],
  args: {
    folder: "/home/user/project",
    onFileSelect: fn(),
  },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      mockTauriInvoke({ local_read_dir: readDir });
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

// A file nested two levels deep is selected — the header breadcrumb shows
// its ancestors; clicking one expands the tree down to it.
export const NestedSelection: Story = {
  args: { selectedPath: "/home/user/project/src/components/Foo.tsx" },
};
