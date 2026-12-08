import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { HOME_CONTENT_WIDTH as W, withContentWidth as framed } from "@/test/storybookContentWidth";
import { ResumeList } from "./ResumeList";
import { sampleResumeItems } from "@/test/liveSessionFixtures";
import type { ResumeFilter } from "@/lib/resumeItems";


const meta = {
  title: "Organisms/ResumeList",
  component: ResumeList,
  tags: ["autodocs"],
  parameters: { layout: "fullscreen" },
  args: {
    items: sampleResumeItems(),
    filter: "all",
    onFilterChange: fn(),
    onOpen: fn(),
    onDismiss: fn(),
  },
  render: function Render(args) {
    const [filter, setFilter] = useState<ResumeFilter>(args.filter);
    return <ResumeList {...args} filter={filter} onFilterChange={setFilter} />;
  },
} satisfies Meta<typeof ResumeList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Window1440: Story = { decorators: [framed(W.window1440)] };

export const Window1100Compact: Story = { args: { layout: "compact" }, decorators: [framed(W.window1100)] };

export const Window1920Rail: Story = { args: { layout: "rail" }, decorators: [framed(W.window1920Right)] };

export const ProjectsFilter: Story = { args: { filter: "project" }, decorators: [framed(W.window1440)] };

export const NoHistoryYet: Story = { args: { items: [] }, decorators: [framed(W.window1440)] };
