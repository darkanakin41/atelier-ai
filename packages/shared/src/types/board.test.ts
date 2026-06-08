import { describe, it, expect } from "vitest";
import {
  ListTicketsRequestSchema,
  GetTicketRequestSchema,
  BoardDescriptorSchema,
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
      BoardDescriptorSchema.parse({ connectionId, provider: "github", query: {} }),
    ).toThrow();
  });

  it("rejects a missing connectionId", () => {
    expect(() => BoardDescriptorSchema.parse({ provider: "gitlab", query: {} })).toThrow();
  });

  it("rejects a missing query", () => {
    expect(() => BoardDescriptorSchema.parse({ connectionId, provider: "gitlab" })).toThrow();
  });
});
