import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Ticket } from "@atelier/shared";
import { TicketCard } from "./TicketCard";
import { labelColor } from "@/lib/ticketColors";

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

const noop = () => {};

describe("TicketCard", () => {
  it("renders key and title", () => {
    render(<TicketCard ticket={ticket()} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    expect(screen.getByText("#2")).toBeInTheDocument();
    expect(screen.getByText("Fix the thing")).toBeInTheDocument();
  });

  it("calls onSelect when clicked", () => {
    const onSelect = vi.fn();
    render(<TicketCard ticket={ticket()} selected={false} onSelect={onSelect} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    screen.getByText("Fix the thing").click();
    expect(onSelect).toHaveBeenCalled();
  });

  it("renders up to 3 label chips with labelColor styling", () => {
    render(
      <TicketCard
        ticket={ticket({ labels: ["bug", "ux", "backend", "docs"] })}
        selected={false}
        onSelect={noop}
        onDragStart={noop}
        onDragEnd={noop}
        dragging={false}
      />,
    );
    expect(screen.getByText("bug")).toBeInTheDocument();
    expect(screen.getByText("ux")).toBeInTheDocument();
    expect(screen.getByText("backend")).toBeInTheDocument();
    expect(screen.queryByText("docs")).not.toBeInTheDocument();
    const expected = labelColor("bug");
    if (expected.backgroundColor) expect(screen.getByText("bug").style.backgroundColor).toBeTruthy();
  });

  it("renders an assignee avatar with initials", () => {
    render(<TicketCard ticket={ticket({ assignee: "Ada Okoye" })} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    expect(screen.getByTitle("Ada Okoye")).toHaveTextContent("AO");
  });

  it("does not render an avatar when unassigned", () => {
    render(<TicketCard ticket={ticket()} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    expect(screen.queryByTitle(/./)).not.toBeInTheDocument();
  });

  it("renders relative updated time when updatedAt is a valid date", () => {
    render(<TicketCard ticket={ticket({ updatedAt: new Date().toISOString() })} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    expect(screen.getByText("just now")).toBeInTheDocument();
  });

  it("omits the updated label when there is no valid date", () => {
    render(<TicketCard ticket={ticket({ updatedAt: undefined, createdAt: undefined })} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging={false} />);
    expect(screen.queryByText(/ago$/)).not.toBeInTheDocument();
  });

  it("shows a sub-task marker when the ticket has a parent", () => {
    render(
      <TicketCard
        ticket={ticket({ parent: { id: "1/1", key: "#1", title: "Parent" } })}
        selected={false}
        onSelect={noop}
        onDragStart={noop}
        onDragEnd={noop}
        dragging={false}
      />,
    );
    expect(screen.getByText("sub-task")).toBeInTheDocument();
  });

  it("shows a linked-children count when the ticket has children", () => {
    render(
      <TicketCard
        ticket={ticket({ children: [{ id: "1/3", key: "#3", title: "Child" }] })}
        selected={false}
        onSelect={noop}
        onDragStart={noop}
        onDragEnd={noop}
        dragging={false}
      />,
    );
    expect(screen.getByText("1 linked")).toBeInTheDocument();
  });

  it("applies dragging opacity class when dragging is true", () => {
    render(<TicketCard ticket={ticket()} selected={false} onSelect={noop} onDragStart={noop} onDragEnd={noop} dragging />);
    expect(screen.getByRole("button")).toHaveClass("opacity-40");
  });
});
