import { describe, it, expect } from "vitest";
import { SessionSchema, CreateSessionSchema, CloseSessionSchema } from "./types/session";

const VALID_SESSION = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  workspaceId: "660e8400-e29b-41d4-a716-446655440001",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: null,
  exitCode: null,
};

describe("SessionSchema", () => {
  it("accepts a valid active session", () => {
    expect(() => SessionSchema.parse(VALID_SESSION)).not.toThrow();
  });

  it("accepts a completed session with exitedAt and exitCode", () => {
    expect(() =>
      SessionSchema.parse({
        ...VALID_SESSION,
        exitedAt: "2024-01-01T01:00:00.000Z",
        exitCode: 0,
      })
    ).not.toThrow();
  });

  it("accepts non-zero exit codes", () => {
    expect(() =>
      SessionSchema.parse({
        ...VALID_SESSION,
        exitedAt: "2024-01-01T01:00:00.000Z",
        exitCode: 1,
      })
    ).not.toThrow();
  });

  it("rejects invalid UUID for id", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, id: "bad-uuid" })
    ).toThrow();
  });

  it("rejects invalid UUID for workspaceId", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, workspaceId: "bad-uuid" })
    ).toThrow();
  });

  it("rejects invalid startedAt datetime", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, startedAt: "not-a-date" })
    ).toThrow();
  });

  it("rejects float exit codes", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, exitCode: 1.5 })
    ).toThrow();
  });
});

describe("CreateSessionSchema", () => {
  it("accepts payload with only id and workspaceId", () => {
    expect(() =>
      CreateSessionSchema.parse({
        id: "550e8400-e29b-41d4-a716-446655440000",
        workspaceId: "660e8400-e29b-41d4-a716-446655440001",
      })
    ).not.toThrow();
  });
});

describe("CloseSessionSchema", () => {
  it("accepts null exitCode", () => {
    expect(() => CloseSessionSchema.parse({ exitCode: null })).not.toThrow();
  });

  it("accepts integer exitCode", () => {
    expect(() => CloseSessionSchema.parse({ exitCode: 0 })).not.toThrow();
  });

  it("rejects float exitCode", () => {
    expect(() => CloseSessionSchema.parse({ exitCode: 0.5 })).toThrow();
  });
});
