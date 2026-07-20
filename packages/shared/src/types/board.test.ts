import { describe, it, expect } from "vitest";
import {
  ListTicketsRequestSchema,
  GetTicketRequestSchema,
  BoardDescriptorSchema,
  ListTicketsResponseSchema,
} from "./board.js";

const connectionId = "11111111-1111-4111-8111-111111111111";

describe("ListTicketsRequestSchema", () => {
  it("accepts an arbitrary opaque query record", () => {
    const req = { connectionId, query: { projectId: "42", labels: ["bug"], state: "opened" } };
    expect(ListTicketsRequestSchema.parse(req)).toEqual(req);
  });

  it("accepts an empty query", () => {
    expect(ListTicketsRequestSchema.parse({ connectionId, query: {} }).query).toEqual({});
  });

  it("rejects a non-object query", () => {
    expect(() => ListTicketsRequestSchema.parse({ connectionId, query: "open" })).toThrow();
  });

  it("rejects a non-UUID connectionId", () => {
    expect(() => ListTicketsRequestSchema.parse({ connectionId: "x", query: {} })).toThrow();
  });

  it("accepts a request with a pageToken string", () => {
    const req = { connectionId, query: {}, pageToken: "abc123" };
    expect(ListTicketsRequestSchema.parse(req)).toEqual(req);
  });

  it("accepts a request without pageToken (field is optional)", () => {
    const req = { connectionId, query: {} };
    expect(ListTicketsRequestSchema.parse(req)).toEqual(req);
  });

  it("rejects a non-string pageToken", () => {
    expect(() => ListTicketsRequestSchema.parse({ connectionId, query: {}, pageToken: 123 })).toThrow();
  });
});

describe("GetTicketRequestSchema", () => {
  it("accepts a connectionId + ticket id", () => {
    expect(GetTicketRequestSchema.parse({ connectionId, id: "42" })).toEqual({
      connectionId,
      id: "42",
    });
  });

  it("rejects a missing ticket id", () => {
    expect(() => GetTicketRequestSchema.parse({ connectionId })).toThrow();
  });

  it("rejects a missing connectionId", () => {
    expect(() => GetTicketRequestSchema.parse({ id: "42" })).toThrow();
  });
});

describe("BoardDescriptorSchema", () => {
  it("accepts a provider + opaque query", () => {
    const desc = { connectionId, provider: "gitlab", query: { projectId: "42" } };
    expect(BoardDescriptorSchema.parse(desc)).toEqual(desc);
  });

  it("rejects an unknown provider", () => {
    expect(() =>
      BoardDescriptorSchema.parse({ connectionId, provider: "bitbucket", query: {} }),
    ).toThrow();
  });

  it("rejects a missing connectionId", () => {
    expect(() => BoardDescriptorSchema.parse({ provider: "gitlab", query: {} })).toThrow();
  });

  it("rejects a missing query", () => {
    expect(() => BoardDescriptorSchema.parse({ connectionId, provider: "gitlab" })).toThrow();
  });
});

describe("ListTicketsResponseSchema", () => {
  it("accepts a valid full response (tickets array, nextPageToken present, isLast false)", () => {
    const response = {
      tickets: [
        {
          id: "1",
          key: "PROJ-1",
          title: "Test ticket",
          description: "A test",
          status: "open",
          url: "https://example.com/ticket/1",
          assignee: "user@example.com",
          author: "author@example.com",
          milestone: "v1.0",
          createdAt: "2024-01-01T00:00:00Z",
          updatedAt: "2024-01-02T00:00:00Z",
          labels: ["bug"],
          parent: null,
          children: [],
          comments: [],
        },
      ],
      nextPageToken: "token123",
      isLast: false,
    };
    expect(ListTicketsResponseSchema.parse(response)).toEqual(response);
  });

  it("accepts a response without nextPageToken (optional)", () => {
    const response = {
      tickets: [],
      isLast: true,
    };
    expect(ListTicketsResponseSchema.parse(response)).toEqual(response);
  });

  it("rejects a response missing isLast", () => {
    const response = {
      tickets: [],
      nextPageToken: "token123",
    };
    expect(() => ListTicketsResponseSchema.parse(response)).toThrow();
  });

  it("accepts a response where ticket has nullish fields", () => {
    const response = {
      tickets: [{
        id: "1", key: "PROJ-1", title: "T", description: "D",
        status: "open", url: "https://example.com/issues/1",
        assignee: null, author: null, milestone: null,
        createdAt: null, updatedAt: null, labels: [], parent: null, children: [],
      }],
      isLast: true,
    };
    expect(ListTicketsResponseSchema.parse(response).tickets[0].assignee).toBeNull();
  });
});
