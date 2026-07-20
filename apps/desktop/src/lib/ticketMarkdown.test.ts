import { describe, it, expect } from "vitest";
import { composeTicketMarkdown } from "./ticketMarkdown";
import type { Ticket } from "@atelier/shared";

const base: Ticket = {
  id: "7/42",
  key: "#42",
  title: "Fix the bug",
  description: "Steps to reproduce",
  status: "opened",
  url: "https://gitlab.example.com/g/p/-/issues/42",
  assignee: null,
  labels: [],
  parent: null,
  children: [],
  comments: [],
};

describe("composeTicketMarkdown", () => {
  it("composes the file at .atelier/TICKET-<key>.md with a pointer instruction", () => {
    const { relPath, instruction, content } = composeTicketMarkdown(base);
    expect(relPath).toBe(".atelier/TICKET-#42.md".replace("#", "-"));
    expect(instruction).toBe(`Read ./${relPath} and start working on it.`);
    expect(content).toContain("# Fix the bug");
    expect(content).toContain("**Key:** #42");
    expect(content).toContain("**Status:** opened");
    expect(content).toContain(base.url);
  });

  it("sanitizes unsafe characters in the key for the filename", () => {
    const { relPath } = composeTicketMarkdown({ ...base, key: "grp/proj#42" });
    expect(relPath).toBe(".atelier/TICKET-grp-proj-42.md");
  });

  it("includes assignee, labels, parent, and children when present", () => {
    const { content } = composeTicketMarkdown({
      ...base,
      assignee: "alice",
      labels: ["bug", "p1"],
      parent: { id: "1", key: "&3", title: "Epic" },
      children: [{ id: "10", key: "#43", title: "Subtask" }],
    });
    expect(content).toContain("**Assignee:** alice");
    expect(content).toContain("**Labels:** bug, p1");
    expect(content).toContain("**Parent:** &3 — Epic");
    expect(content).toContain("#43 — Subtask");
  });

  it("omits absent sections and notes an empty description", () => {
    const { content } = composeTicketMarkdown({ ...base, description: "" });
    expect(content).not.toContain("**Assignee:**");
    expect(content).not.toContain("**Parent:**");
    expect(content).not.toContain("## Children");
    expect(content).toContain("_No description._");
  });

  it("omits the Comments section when there are none", () => {
    const { content } = composeTicketMarkdown({ ...base, comments: [] });
    expect(content).not.toContain("## Comments");
  });

  it("renders each comment with its author under a Comments section", () => {
    const { content } = composeTicketMarkdown({
      ...base,
      comments: [
        { id: "1", author: "alice", body: "First note", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: "2", author: null, body: "Second note", createdAt: null },
      ],
    });
    expect(content).toContain("## Comments");
    expect(content).toContain("**alice:**");
    expect(content).toContain("First note");
    expect(content).toContain("**unknown:**");
    expect(content).toContain("Second note");
  });
});
