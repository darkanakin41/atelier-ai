import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Ticket } from "@atelier/shared";
import { BoardColumns } from "./BoardColumns";

const ticket = (over: Partial<Ticket> = {}): Ticket => ({
  id: "1",
  key: "#1",
  title: "A ticket",
  description: "",
  status: "opened",
  url: "https://x/1",
  assignee: null,
  labels: [],
  parent: undefined,
  children: [],
  comments: [],
  ...over,
});

describe("BoardColumns", () => {
  it("renders all 5 column headers", () => {
    render(<BoardColumns tickets={[]} onSelect={vi.fn()} onMove={vi.fn()} loading={false} />);
    expect(screen.getByText("Open")).toBeInTheDocument();
    expect(screen.getByText("In Progress")).toBeInTheDocument();
    expect(screen.getByText("In Review")).toBeInTheDocument();
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("buckets tickets into the correct column by status", () => {
    render(
      <BoardColumns
        tickets={[ticket({ id: "1", title: "Opened one", status: "opened" }), ticket({ id: "2", title: "Done one", status: "closed" })]}
        onSelect={vi.fn()}
        onMove={vi.fn()}
        loading={false}
      />,
    );
    expect(screen.getByText("Opened one")).toBeInTheDocument();
    expect(screen.getByText("Done one")).toBeInTheDocument();
  });

  it("shows an empty hint for a column with no tickets", () => {
    render(<BoardColumns tickets={[]} onSelect={vi.fn()} onMove={vi.fn()} loading={false} />);
    expect(screen.getAllByText("No tickets").length).toBe(5);
  });

  it("shows loading skeletons instead of the empty hint while loading", () => {
    const { container } = render(<BoardColumns tickets={[]} onSelect={vi.fn()} onMove={vi.fn()} loading />);
    expect(screen.queryByText("No tickets")).not.toBeInTheDocument();
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });

  it("calls onSelect with the ticket when a card is clicked", () => {
    const onSelect = vi.fn();
    const t = ticket({ title: "Click me" });
    render(<BoardColumns tickets={[t]} onSelect={onSelect} onMove={vi.fn()} loading={false} />);
    fireEvent.click(screen.getByText("Click me"));
    expect(onSelect).toHaveBeenCalledWith(t);
  });

  it("calls onMove with the target column key when a ticket is dropped there", () => {
    const onMove = vi.fn();
    const t = ticket({ id: "1", title: "Movable", status: "opened" });
    render(<BoardColumns tickets={[t]} onSelect={vi.fn()} onMove={onMove} loading={false} />);

    const doneBody = screen.getByText("Done").closest("div")!.nextElementSibling as HTMLElement;
    fireEvent.drop(doneBody, { dataTransfer: { getData: () => "1" } });
    expect(onMove).toHaveBeenCalledWith(t, "done");
  });

  it("does not call onMove when dropped on the ticket's current column", () => {
    const onMove = vi.fn();
    const t = ticket({ id: "1", title: "Stays put", status: "opened" });
    render(<BoardColumns tickets={[t]} onSelect={vi.fn()} onMove={onMove} loading={false} />);

    const openBody = screen.getByText("Open").closest("div")!.nextElementSibling as HTMLElement;
    fireEvent.drop(openBody, { dataTransfer: { getData: () => "1" } });
    expect(onMove).not.toHaveBeenCalled();
  });

  it("highlights the selected ticket", () => {
    const t = ticket({ title: "Selected one" });
    render(<BoardColumns tickets={[t]} selectedId={t.id} onSelect={vi.fn()} onMove={vi.fn()} loading={false} />);
    expect(screen.getByText("Selected one").closest("button")).toHaveClass("border-l-primary");
  });
});
