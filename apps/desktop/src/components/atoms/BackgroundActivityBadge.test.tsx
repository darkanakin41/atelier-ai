import { describe, it, expect } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { BackgroundActivityBadge } from "./BackgroundActivityBadge";

describe("BackgroundActivityBadge", () => {
  it("renders nothing when there are no sources", () => {
    const { container } = render(<BackgroundActivityBadge sources={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders an icon with no count for a single source", () => {
    const { container } = render(<BackgroundActivityBadge sources={["workflow"]} />);
    expect(container.querySelector(".lucide-activity")).toBeInTheDocument();
    expect(screen.queryByText("2")).not.toBeInTheDocument();
  });

  it("shows a count when more than one source is active", () => {
    render(<BackgroundActivityBadge sources={["workflow", "shell"]} />);
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("labels the accessible name and tooltip with every active source", async () => {
    const { container } = render(<BackgroundActivityBadge sources={["workflow", "shell"]} />);
    expect(screen.getByRole("img", { name: "Background shell, Workflow running" })).toBeInTheDocument();

    const trigger = container.querySelector('[data-slot="tooltip-trigger"]') as HTMLElement;
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Background shell, Workflow running");
  });
});
