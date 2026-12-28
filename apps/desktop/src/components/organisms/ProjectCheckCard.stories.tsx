import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { checkKey, type CheckResult } from "@/lib/projectCheck";
import { useProjectChecks } from "@/store/projectChecks";
import { makeCheckRequest, makeCheckResult } from "@/test/checkFixtures";
import { ProjectCheckCard } from "./ProjectCheckCard";

const OUTPUT = `${Array.from({ length: 5_000 }, (_, i) => ` ✓ lib/part${i}.test.ts (22 tests)`).join("\n")}
 ✗ lib/cart.test.ts (14 tests | 3 failed)
   ✗ rounds each line before the total
     Expected: 42.00
     Received: 41.99

 Tests  3 failed | 412 passed
`;

const show = (result: Partial<CheckResult>, width: number) => (Story: () => React.ReactElement) => {
  useProjectChecks.setState({ runs: [], results: { [checkKey({ folder: "/a" })]: makeCheckResult(result) }, workStates: {} });
  return <div style={{ width }}><Story /></div>;
};

const failed = { result: "failed", exitCode: 1, output: OUTPUT, totalLines: 12_000 } as const;

const meta = {
  title: "Organisms/ProjectCheckCard",
  component: ProjectCheckCard,
  args: { request: makeCheckRequest(), onSetUp: fn(), onPutInPrompt: fn() },
} satisfies Meta<typeof ProjectCheckCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Failed: Story = { decorators: [show(failed, 1000)] };

export const FailedNarrow: Story = { decorators: [show(failed, 360)] };

export const AfterRestart: Story = { decorators: [show({ ...failed, output: undefined }, 1000)] };
