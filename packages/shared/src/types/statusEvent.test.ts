import { describe, it, expect } from "vitest";
import { StatusEventBodySchema, StatusEventSchema } from "./statusEvent";

const VALID_BODY = { event: "started", ts: 1000 };

const VALID_EVENT = {
  id: 1,
  sessionId: "550e8400-e29b-41d4-a716-446655440000",
  ts: "2024-01-01T00:00:00.000Z",
  event: "tool",
  toolName: "Edit",
  toolTarget: "foo.rs",
};

describe("StatusEventBodySchema", () => {
  it("accepts a valid started body", () => {
    expect(() => StatusEventBodySchema.parse(VALID_BODY)).not.toThrow();
  });

  it("accepts a tool body with toolName/toolTarget", () => {
    expect(() =>
      StatusEventBodySchema.parse({ event: "tool", ts: 1000, toolName: "Edit", toolTarget: "foo.rs" }),
    ).not.toThrow();
  });

  it("accepts a body missing toolName/toolTarget (optional)", () => {
    expect(() => StatusEventBodySchema.parse({ event: "blocked", ts: 1000 })).not.toThrow();
  });

  it("rejects an unknown event kind", () => {
    expect(() => StatusEventBodySchema.parse({ event: "bogus", ts: 1000 })).toThrow();
  });

  it("rejects zero ts (must be positive)", () => {
    expect(() => StatusEventBodySchema.parse({ ...VALID_BODY, ts: 0 })).toThrow();
  });

  it("rejects negative ts", () => {
    expect(() => StatusEventBodySchema.parse({ ...VALID_BODY, ts: -1 })).toThrow();
  });

  it("rejects float ts", () => {
    expect(() => StatusEventBodySchema.parse({ ...VALID_BODY, ts: 1.5 })).toThrow();
  });

  it("rejects missing event", () => {
    expect(() => StatusEventBodySchema.parse({ ts: 1000 })).toThrow();
  });

  it("rejects non-string toolName", () => {
    expect(() => StatusEventBodySchema.parse({ ...VALID_BODY, toolName: 42 })).toThrow();
  });
});

describe("StatusEventSchema", () => {
  it("accepts a valid persisted event", () => {
    expect(() => StatusEventSchema.parse(VALID_EVENT)).not.toThrow();
  });

  it("accepts null toolName/toolTarget", () => {
    expect(() =>
      StatusEventSchema.parse({ ...VALID_EVENT, toolName: null, toolTarget: null }),
    ).not.toThrow();
  });

  it("accepts id of 0", () => {
    expect(() => StatusEventSchema.parse({ ...VALID_EVENT, id: 0 })).not.toThrow();
  });

  it("rejects float id", () => {
    expect(() => StatusEventSchema.parse({ ...VALID_EVENT, id: 1.5 })).toThrow();
  });

  it("rejects invalid sessionId UUID", () => {
    expect(() => StatusEventSchema.parse({ ...VALID_EVENT, sessionId: "not-uuid" })).toThrow();
  });

  it("rejects invalid ts datetime string", () => {
    expect(() => StatusEventSchema.parse({ ...VALID_EVENT, ts: "not-a-date" })).toThrow();
  });

  it("rejects an unknown event kind", () => {
    expect(() => StatusEventSchema.parse({ ...VALID_EVENT, event: "bogus" })).toThrow();
  });

  it("rejects missing toolName/toolTarget (required, nullable not optional)", () => {
    const { toolName, ...rest } = VALID_EVENT;
    expect(() => StatusEventSchema.parse(rest)).toThrow();
  });
});
