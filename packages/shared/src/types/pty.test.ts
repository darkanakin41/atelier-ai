import { describe, it, expect } from "vitest";
import {
  PtyChunkSchema,
  PtyEventSchema,
  PtyWatchMessageSchema,
  PtyWatchInputSchema,
  PtyWatchControlDeniedSchema,
} from "./pty";

const VALID_CHUNK = { ts: 1000, data: "aGVsbG8=" };

const VALID_EVENT = {
  id: 1,
  sessionId: "550e8400-e29b-41d4-a716-446655440000",
  ts: "2024-01-01T00:00:00.000Z",
  data: "aGVsbG8=",
};

describe("PtyChunkSchema", () => {
  it("accepts a valid chunk", () => {
    expect(() => PtyChunkSchema.parse(VALID_CHUNK)).not.toThrow();
  });

  it("rejects zero ts (must be positive)", () => {
    expect(() => PtyChunkSchema.parse({ ...VALID_CHUNK, ts: 0 })).toThrow();
  });

  it("rejects negative ts", () => {
    expect(() => PtyChunkSchema.parse({ ...VALID_CHUNK, ts: -1 })).toThrow();
  });

  it("rejects float ts", () => {
    expect(() => PtyChunkSchema.parse({ ...VALID_CHUNK, ts: 1.5 })).toThrow();
  });

  it("rejects non-string data", () => {
    expect(() => PtyChunkSchema.parse({ ...VALID_CHUNK, data: 42 })).toThrow();
  });

  it("rejects missing data", () => {
    expect(() => PtyChunkSchema.parse({ ts: 1000 })).toThrow();
  });
});

describe("PtyEventSchema", () => {
  it("accepts a valid event", () => {
    expect(() => PtyEventSchema.parse(VALID_EVENT)).not.toThrow();
  });

  it("accepts id of 0", () => {
    expect(() => PtyEventSchema.parse({ ...VALID_EVENT, id: 0 })).not.toThrow();
  });

  it("rejects float id", () => {
    expect(() => PtyEventSchema.parse({ ...VALID_EVENT, id: 1.5 })).toThrow();
  });

  it("rejects invalid sessionId UUID", () => {
    expect(() => PtyEventSchema.parse({ ...VALID_EVENT, sessionId: "not-uuid" })).toThrow();
  });

  it("rejects invalid ts datetime string", () => {
    expect(() => PtyEventSchema.parse({ ...VALID_EVENT, ts: "not-a-date" })).toThrow();
  });

  it("rejects non-string data", () => {
    expect(() => PtyEventSchema.parse({ ...VALID_EVENT, data: null })).toThrow();
  });
});

describe("PtyWatchMessageSchema", () => {
  it("accepts a backlog message", () => {
    expect(() =>
      PtyWatchMessageSchema.parse({
        type: "backlog",
        events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }],
      }),
    ).not.toThrow();
  });

  it("accepts a chunk message", () => {
    expect(() =>
      PtyWatchMessageSchema.parse({ type: "chunk", ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }),
    ).not.toThrow();
  });

  it("accepts a closed message", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "closed" })).not.toThrow();
  });

  it("rejects an unknown type", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "bogus" })).toThrow();
  });

  it("rejects a chunk message missing data", () => {
    expect(() => PtyWatchMessageSchema.parse({ type: "chunk", ts: "2024-01-01T00:00:00.000Z" })).toThrow();
  });
});

describe("PtyWatchInputSchema", () => {
  it("accepts a valid input frame", () => {
    expect(() => PtyWatchInputSchema.parse({ type: "input", data: "aGVsbG8=" })).not.toThrow();
  });

  it("rejects a missing data field", () => {
    expect(() => PtyWatchInputSchema.parse({ type: "input" })).toThrow();
  });

  it("rejects an unknown type", () => {
    expect(() => PtyWatchInputSchema.parse({ type: "bogus", data: "aGVsbG8=" })).toThrow();
  });
});

describe("PtyWatchControlDeniedSchema", () => {
  it("accepts a controlDenied frame", () => {
    expect(() => PtyWatchControlDeniedSchema.parse({ type: "controlDenied" })).not.toThrow();
  });

  it("rejects an unknown type", () => {
    expect(() => PtyWatchControlDeniedSchema.parse({ type: "bogus" })).toThrow();
  });
});
