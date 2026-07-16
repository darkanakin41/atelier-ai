import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { CodeViewer } from "./CodeViewer";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";

const SAMPLE_CODE = `export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}
`;

const meta = {
  title: "Organisms/CodeViewer",
  component: CodeViewer,
  tags: ["autodocs"],
  args: {
    filename: "example.ts",
    path: "/workspace/example.ts",
    onClose: fn(),
  },
  parameters: { layout: "padded" },
  decorators: [
    (Story) => {
      mockTauriInvoke({ local_read_file: () => SAMPLE_CODE });
      return (
        <div className="h-96 w-full border border-border">
          <Story />
        </div>
      );
    },
  ],
} satisfies Meta<typeof CodeViewer>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoHeader: Story = {
  args: { hideHeader: true },
};

export const MarkdownFile: Story = {
  args: { filename: "README.md", path: "/workspace/README.md" },
  decorators: [
    (Story) => {
      mockTauriInvoke({ local_read_file: () => "# Hello\n\nSome **markdown** content." });
      return <Story />;
    },
  ],
};
