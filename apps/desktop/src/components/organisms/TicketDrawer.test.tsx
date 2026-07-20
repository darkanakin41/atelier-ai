import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Ticket } from "@atelier/shared";
import { TicketDrawer } from "./TicketDrawer";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "1/2",
  key: "grp#2",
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

describe("TicketDrawer", () => {
  it("renders nothing open when ticket is null", () => {
    render(<TicketDrawer ticket={null} onOpenChange={vi.fn()} onSelectRef={vi.fn()} onSendToAgent={vi.fn()} />);
    expect(screen.queryByText("Fix the thing")).not.toBeInTheDocument();
  });

  it("renders the ticket key, title, and Send to agent button when open", () => {
    render(<TicketDrawer ticket={ticket()} onOpenChange={vi.fn()} onSelectRef={vi.fn()} onSendToAgent={vi.fn()} />);
    expect(screen.getByText("grp#2")).toBeInTheDocument();
    expect(screen.getByText("Fix the thing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send to agent/i })).toBeInTheDocument();
  });

  it("calls onSendToAgent with the ticket when the button is clicked", () => {
    const onSendToAgent = vi.fn();
    const t = ticket();
    render(<TicketDrawer ticket={t} onOpenChange={vi.fn()} onSelectRef={vi.fn()} onSendToAgent={onSendToAgent} />);
    fireEvent.click(screen.getByRole("button", { name: /send to agent/i }));
    expect(onSendToAgent).toHaveBeenCalledWith(t);
  });

  it("forwards onSelectRef from a child ref click", () => {
    const onSelectRef = vi.fn();
    const child = { id: "1/3", key: "grp#3", title: "Subtask" };
    render(<TicketDrawer ticket={ticket({ children: [child] })} onOpenChange={vi.fn()} onSelectRef={onSelectRef} onSendToAgent={vi.fn()} />);
    fireEvent.click(screen.getByText("Subtask"));
    expect(onSelectRef).toHaveBeenCalledWith(child);
  });

  it("calls onOpenChange(false) when the close button is clicked", () => {
    const onOpenChange = vi.fn();
    render(<TicketDrawer ticket={ticket()} onOpenChange={onOpenChange} onSelectRef={vi.fn()} onSendToAgent={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
