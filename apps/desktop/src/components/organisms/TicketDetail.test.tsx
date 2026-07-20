import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Ticket } from "@atelier/shared";
import { TicketDetail } from "./TicketDetail";

const base: Ticket = {
  id: "1/2",
  key: "grp#2",
  title: "Fix the thing",
  description: "A description",
  status: "opened",
  url: "https://gitlab.example/issues/2",
  assignee: "alice",
  labels: ["bug"],
  parent: undefined,
  children: [],
  comments: [],
};

describe("TicketDetail", () => {
  it("renders title, key and an external link", () => {
    render(<TicketDetail ticket={base} onSelectRef={vi.fn()} />);
    expect(screen.getByText("Fix the thing")).toBeInTheDocument();
    expect(screen.getByText("grp#2")).toBeInTheDocument();
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", base.url);
    expect(link).toHaveAttribute("rel", expect.stringContaining("noreferrer"));
  });

  it("renders nothing for parent/children when absent", () => {
    render(<TicketDetail ticket={base} onSelectRef={vi.fn()} />);
    expect(screen.queryByText("Parent")).not.toBeInTheDocument();
    expect(screen.queryByText("Children")).not.toBeInTheDocument();
  });

  it("renders the parent and calls onSelectRef when clicked", () => {
    const onSelectRef = vi.fn();
    const parent = { id: "1/1", key: "grp#1", title: "Epic" };
    render(<TicketDetail ticket={{ ...base, parent }} onSelectRef={onSelectRef} />);
    fireEvent.click(screen.getByText("Epic"));
    expect(onSelectRef).toHaveBeenCalledWith(parent);
  });

  it("renders children and calls onSelectRef for the clicked child", () => {
    const onSelectRef = vi.fn();
    const child = { id: "1/3", key: "grp#3", title: "Subtask" };
    render(<TicketDetail ticket={{ ...base, children: [child] }} onSelectRef={onSelectRef} />);
    fireEvent.click(screen.getByText("Subtask"));
    expect(onSelectRef).toHaveBeenCalledWith(child);
  });

  it("renders nothing for the description when it is absent", () => {
    render(<TicketDetail ticket={{ ...base, description: "" }} onSelectRef={vi.fn()} />);
    expect(screen.queryByText("A description")).not.toBeInTheDocument();
  });

  it("renders the description as markdown", () => {
    render(
      <TicketDetail
        ticket={{ ...base, description: "**bold** [site](https://example.com/x)" }}
        onSelectRef={vi.fn()}
      />,
    );
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    const links = screen.getAllByRole("link");
    expect(links.some((a) => a.getAttribute("href") === "https://example.com/x")).toBe(true);
  });

  it("renders milestone, author and dates when present", () => {
    render(
      <TicketDetail
        ticket={{ ...base, milestone: "v1", author: "bob", createdAt: "2026-06-01T00:00:00.000Z" }}
        onSelectRef={vi.fn()}
      />,
    );
    expect(screen.getByText("Milestone")).toBeInTheDocument();
    expect(screen.getByText("v1")).toBeInTheDocument();
    expect(screen.getByText("@bob")).toBeInTheDocument();
    expect(screen.getByText("Created")).toBeInTheDocument();
  });

  it("renders no metadata block when milestone/author/dates are absent", () => {
    render(<TicketDetail ticket={base} onSelectRef={vi.fn()} />);
    expect(screen.queryByText("Milestone")).not.toBeInTheDocument();
    expect(screen.queryByText("Author")).not.toBeInTheDocument();
    expect(screen.queryByText("Created")).not.toBeInTheDocument();
  });

  it("shows a malformed date verbatim", () => {
    render(<TicketDetail ticket={{ ...base, createdAt: "not-a-date" }} onSelectRef={vi.fn()} />);
    expect(screen.getByText("not-a-date")).toBeInTheDocument();
  });

  it("renders no assignee when absent", () => {
    render(<TicketDetail ticket={{ ...base, assignee: null }} onSelectRef={vi.fn()} />);
    expect(screen.queryByText(/^@/)).not.toBeInTheDocument();
  });

  it("renders no labels block when labels are empty", () => {
    render(<TicketDetail ticket={{ ...base, labels: [] }} onSelectRef={vi.fn()} />);
    expect(screen.queryByText("bug")).not.toBeInTheDocument();
  });

  it("does not render the external link for a non-http(s) url", () => {
    render(<TicketDetail ticket={{ ...base, url: "javascript:alert(1)" }} onSelectRef={vi.fn()} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
