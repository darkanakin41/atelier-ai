import { describe, it, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { ScheduledBadge } from "./ScheduledBadge";

describe("ScheduledBadge", () => {
  it("renders nothing when not scheduled", () => {
    const { container } = render(<ScheduledBadge scheduled={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when scheduled is omitted", () => {
    const { container } = render(<ScheduledBadge />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders an alarm-clock icon with an accessible name when scheduled", () => {
    const { container } = render(<ScheduledBadge scheduled />);
    expect(container.querySelector(".lucide-alarm-clock")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Scheduled to resume" })).toBeInTheDocument();
  });

  it("shows a tooltip on focus", async () => {
    const { container } = render(<ScheduledBadge scheduled />);
    const trigger = container.querySelector('[data-slot="tooltip-trigger"]') as HTMLElement;
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Scheduled to resume");
  });
});
