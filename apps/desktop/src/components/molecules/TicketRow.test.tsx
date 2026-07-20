import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Ticket } from "@atelier/shared";
import { TicketRow } from "./TicketRow";
import { statusColor, labelColor } from "@/lib/ticketColors";

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "1/2",
  key: "#2",
  title: "Fix the thing",
  description: "",
  status: "opened",
  url: "https://x/2",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  comments: [],
  ...over,
});

describe("TicketRow", () => {
  it("renders key, title, and status", () => {
    render(<TicketRow ticket={ticket()} selected={false} onSelect={() => {}} />);
    expect(screen.getByText("#2")).toBeInTheDocument();
    expect(screen.getByText("Fix the thing")).toBeInTheDocument();
    expect(screen.getByText("opened")).toBeInTheDocument();
  });

  it("applies statusColor inline style to the status badge", () => {
    render(<TicketRow ticket={ticket({ status: "closed" })} selected={false} onSelect={() => {}} />);
    const badge = screen.getByText("closed");
    const expected = statusColor("closed");
    if (expected.backgroundColor) expect(badge.style.backgroundColor).toBeTruthy();
    if (expected.color) expect(badge.style.color).toBeTruthy();
  });

  it("applies labelColor inline style to each label chip", () => {
    render(<TicketRow ticket={ticket({ labels: ["bug", "frontend"] })} selected={false} onSelect={() => {}} />);
    const bugChip = screen.getByText("bug");
    const feChip = screen.getByText("frontend");
    const bugExpected = labelColor("bug");
    const feExpected = labelColor("frontend");
    if (bugExpected.backgroundColor) expect(bugChip.style.backgroundColor).toBeTruthy();
    if (feExpected.backgroundColor) expect(feChip.style.backgroundColor).toBeTruthy();
    // Different labels get different hues
    expect(bugChip.style.color).not.toBe(feChip.style.color);
  });

  it("renders assignee when present", () => {
    render(<TicketRow ticket={ticket({ assignee: "alice" })} selected={false} onSelect={() => {}} />);
    expect(screen.getByText("@alice")).toBeInTheDocument();
  });

  it("does not render the label/assignee row when both are absent", () => {
    const { container } = render(<TicketRow ticket={ticket()} selected={false} onSelect={() => {}} />);
    expect(container.querySelectorAll(".flex.w-full.flex-wrap")).toHaveLength(0);
  });
});
