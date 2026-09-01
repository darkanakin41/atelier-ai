import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusBadge } from "./StatusBadge";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { SessionStatus } from "@/lib/sessionStatus";

const meta = {
  title: "Molecules/StatusBadge",
  component: StatusBadge,
  tags: ["autodocs"],
  // The background-activity/scheduled modifiers are Tooltip-wrapped, which
  // throws outside a TooltipProvider — no other existing story needs one yet.
  decorators: [(Story) => <TooltipProvider><Story /></TooltipProvider>],
} satisfies Meta<typeof StatusBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

const STATUSES: SessionStatus[] = ["working", "blocked", "done", "idle", "exited"];

// Full combination matrix in one grid — primary status alone, + background
// activity, + scheduled, + both — for a single visual legibility/clutter
// check across every case at once (see #452's manual-verification criterion).
export const CombinationMatrix: Story = {
  // `render` builds its own grid ignoring `args` — a value is still required
  // to satisfy StoryObj's derived type.
  args: { status: "idle" },
  render: () => (
    <table className="border-separate border-spacing-2 font-mono text-xs">
      <thead>
        <tr>
          <th className="text-left text-subtle-foreground">status</th>
          <th className="text-left text-subtle-foreground">alone</th>
          <th className="text-left text-subtle-foreground">+ activity</th>
          <th className="text-left text-subtle-foreground">+ scheduled</th>
          <th className="text-left text-subtle-foreground">+ both</th>
        </tr>
      </thead>
      <tbody>
        {STATUSES.map((status) => (
          <tr key={status}>
            <td className="text-subtle-foreground">{status}</td>
            <td>
              <StatusBadge status={status} />
            </td>
            <td>
              <StatusBadge status={status} backgroundActivity={["workflow", "monitor"]} />
            </td>
            <td>
              <StatusBadge status={status} scheduled />
            </td>
            <td>
              <StatusBadge status={status} backgroundActivity={["watch"]} scheduled />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ),
};
