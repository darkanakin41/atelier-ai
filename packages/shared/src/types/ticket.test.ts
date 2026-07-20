import { describe, it, expect } from "vitest";
import { TicketSchema, TicketRefSchema, TicketCommentSchema } from "./ticket.js";

const base = {
  id: "9",
  key: "#42",
  title: "Fix the bug",
  description: "Steps to reproduce…",
  status: "opened",
  url: "https://gitlab.example.com/foo/bar/-/issues/42",
  labels: ["bug", "backend"],
  children: [],
};

describe("TicketRefSchema", () => {
  it("accepts a full ref", () => {
    const ref = { id: "9", key: "#42", title: "Fix the bug" };
    expect(TicketRefSchema.parse(ref)).toEqual(ref);
  });

  it("rejects a ref missing its key", () => {
    expect(() => TicketRefSchema.parse({ id: "9", title: "x" })).toThrow();
  });
});

describe("TicketSchema", () => {
  it("accepts a full ticket with parent, children, and assignee", () => {
    const ticket = {
      ...base,
      assignee: "alice",
      parent: { id: "1", key: "&3", title: "Epic" },
      children: [{ id: "10", key: "#43", title: "Subtask" }],
    };
    expect(TicketSchema.parse(ticket)).toEqual({ ...ticket, comments: [] });
  });

  it("accepts a ticket with no assignee and no parent", () => {
    const parsed = TicketSchema.parse(base);
    expect(parsed.assignee).toBeUndefined();
    expect(parsed.parent).toBeUndefined();
    expect(parsed.children).toEqual([]);
  });

  it("accepts a null assignee and null parent (provider may serialize absence as null)", () => {
    const parsed = TicketSchema.parse({ ...base, assignee: null, parent: null });
    expect(parsed.assignee).toBeNull();
    expect(parsed.parent).toBeNull();
  });

  it("accepts empty labels", () => {
    expect(TicketSchema.parse({ ...base, labels: [] }).labels).toEqual([]);
  });

  it("accepts optional milestone, author, and timestamps", () => {
    const parsed = TicketSchema.parse({
      ...base,
      milestone: "v1",
      author: "bob",
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
    });
    expect(parsed.milestone).toBe("v1");
    expect(parsed.author).toBe("bob");
    expect(parsed.createdAt).toBe("2026-06-01T00:00:00.000Z");
  });

  it("leaves milestone, author, and timestamps undefined when absent", () => {
    const parsed = TicketSchema.parse(base);
    expect(parsed.milestone).toBeUndefined();
    expect(parsed.author).toBeUndefined();
    expect(parsed.createdAt).toBeUndefined();
    expect(parsed.updatedAt).toBeUndefined();
  });

  it("accepts null milestone/author/timestamps (provider may serialize absence as null)", () => {
    const parsed = TicketSchema.parse({ ...base, milestone: null, author: null, createdAt: null, updatedAt: null });
    expect(parsed.milestone).toBeNull();
    expect(parsed.author).toBeNull();
  });

  it("rejects a missing title", () => {
    const { title: _omit, ...withoutTitle } = base;
    expect(() => TicketSchema.parse(withoutTitle)).toThrow();
  });

  it("rejects a non-URL url", () => {
    expect(() => TicketSchema.parse({ ...base, url: "not a url" })).toThrow();
  });

  it("rejects labels that are not strings", () => {
    expect(() => TicketSchema.parse({ ...base, labels: [1, 2] })).toThrow();
  });
});

describe("TicketCommentSchema", () => {
  it("accepts a full comment", () => {
    expect(
      TicketCommentSchema.parse({ id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00.000Z" }),
    ).toEqual({ id: "1", author: "alice", body: "hi", createdAt: "2026-01-01T00:00:00.000Z" });
  });

  it("accepts a null author and createdAt", () => {
    expect(TicketCommentSchema.parse({ id: "1", author: null, body: "hi", createdAt: null })).toMatchObject({
      author: null,
      createdAt: null,
    });
  });

  it("rejects a comment missing body", () => {
    expect(() => TicketCommentSchema.parse({ id: "1", author: null, createdAt: null })).toThrow();
  });

  it("rejects a comment missing id", () => {
    expect(() => TicketCommentSchema.parse({ author: null, body: "hi", createdAt: null })).toThrow();
  });

  it("rejects a non-string body", () => {
    expect(() => TicketCommentSchema.parse({ id: "1", author: null, body: 42, createdAt: null })).toThrow();
  });
});

describe("TicketSchema.comments", () => {
  it("defaults to an empty array when omitted", () => {
    expect(TicketSchema.parse(base).comments).toEqual([]);
  });

  it("accepts a populated comments array", () => {
    const withComments = { ...base, comments: [{ id: "1", author: "bob", body: "note", createdAt: null }] };
    expect(TicketSchema.parse(withComments).comments).toHaveLength(1);
  });

  it("rejects an invalid comment inside the array", () => {
    expect(() => TicketSchema.parse({ ...base, comments: [{ id: "1" }] })).toThrow();
  });
});
