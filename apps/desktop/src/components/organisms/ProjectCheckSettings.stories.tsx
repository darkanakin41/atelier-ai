import type { Meta, StoryObj } from "@storybook/react-vite";
import { mockTauriInvoke } from "@/lib/storybookTauriMock";
import { useProjectChecks } from "@/store/projectChecks";
import { ProjectCheckSettings } from "./ProjectCheckSettings";

const meta = {
  title: "Organisms/ProjectCheckSettings",
  component: ProjectCheckSettings,
  args: {
    project: {
      id: "p1",
      name: "storefront",
      folders: ["/src/storefront", "/src/storefront-api"],
      defaultAgentId: "claude",
      createdAt: 0,
      check: { command: "pnpm check", automatic: false, timeoutMinutes: 10 },
    },
  },
  decorators: [
    (Story) => {
      useProjectChecks.setState({ runs: [], results: {} });
      mockTauriInvoke({
        read_npm_scripts: () => ({ package_manager: "pnpm", scripts: ["check", "test", "lint", "dev"].map((name) => ({ name, command: "" })) }),
      });
      return <div style={{ width: 760 }}><Story /></div>;
    },
  ],
} satisfies Meta<typeof ProjectCheckSettings>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Set: Story = {};

export const NotSet: Story = { args: { project: { ...meta.args.project, check: undefined } } };
