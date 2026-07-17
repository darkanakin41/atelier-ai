import { describe, it, expect } from "vitest";
import { SessionSchema, CreateSessionSchema, CloseSessionSchema, TakeControlRequestSchema } from "./session";

const VALID_SESSION = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  workspaceId: "660e8400-e29b-41d4-a716-446655440001",
  ownerMachineId: null,
  controllerMachineId: null,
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

  it("accepts a non-null ownerMachineId and controllerMachineId", () => {
    expect(() =>
      SessionSchema.parse({
        ...VALID_SESSION,
        ownerMachineId: "770e8400-e29b-41d4-a716-446655440002",
        controllerMachineId: "770e8400-e29b-41d4-a716-446655440002",
      })
    ).not.toThrow();
  });

  it("rejects an invalid UUID for ownerMachineId", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, ownerMachineId: "not-a-uuid" })
    ).toThrow();
  });

  it("rejects an invalid UUID for controllerMachineId", () => {
    expect(() =>
      SessionSchema.parse({ ...VALID_SESSION, controllerMachineId: "not-a-uuid" })
    ).toThrow();
  });

  it("rejects a missing controllerMachineId", () => {
    const { controllerMachineId: _omit, ...withoutController } = VALID_SESSION;
    expect(() => SessionSchema.parse(withoutController)).toThrow();
  });

  it("rejects a missing ownerMachineId", () => {
    const { ownerMachineId: _omit, ...withoutOwner } = VALID_SESSION;
    expect(() => SessionSchema.parse(withoutOwner)).toThrow();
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

  it("defaults ownerMachineId/controllerMachineId to undefined when omitted", () => {
    const parsed = CreateSessionSchema.parse({
      id: "550e8400-e29b-41d4-a716-446655440000",
      workspaceId: "660e8400-e29b-41d4-a716-446655440001",
    });
    expect(parsed.ownerMachineId).toBeUndefined();
    expect(parsed.controllerMachineId).toBeUndefined();
  });

  it("accepts explicit ownerMachineId and controllerMachineId", () => {
    const parsed = CreateSessionSchema.parse({
      id: "550e8400-e29b-41d4-a716-446655440000",
      workspaceId: "660e8400-e29b-41d4-a716-446655440001",
      ownerMachineId: "770e8400-e29b-41d4-a716-446655440002",
      controllerMachineId: "770e8400-e29b-41d4-a716-446655440002",
    });
    expect(parsed.ownerMachineId).toBe("770e8400-e29b-41d4-a716-446655440002");
    expect(parsed.controllerMachineId).toBe("770e8400-e29b-41d4-a716-446655440002");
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

describe("TakeControlRequestSchema", () => {
  it("accepts a valid requestingMachineId", () => {
    expect(() =>
      TakeControlRequestSchema.parse({ requestingMachineId: "550e8400-e29b-41d4-a716-446655440000" }),
    ).not.toThrow();
  });

  it("rejects a missing requestingMachineId", () => {
    expect(() => TakeControlRequestSchema.parse({})).toThrow();
  });

  it("rejects an invalid UUID", () => {
    expect(() => TakeControlRequestSchema.parse({ requestingMachineId: "not-a-uuid" })).toThrow();
  });
});

import { SessionSearchQuerySchema, SessionSearchResultSchema } from "./session";

describe("SessionSearchQuerySchema", () => {
  it("accepts a query of 2 or more characters", () => {
    expect(() => SessionSearchQuerySchema.parse({ q: "ab" })).not.toThrow();
  });

  it("rejects a query shorter than 2 characters", () => {
    expect(() => SessionSearchQuerySchema.parse({ q: "a" })).toThrow();
  });

  it("rejects a missing q", () => {
    expect(() => SessionSearchQuerySchema.parse({})).toThrow();
  });
});

describe("SessionSearchResultSchema", () => {
  const VALID_RESULT = {
    sessionId: "550e8400-e29b-41d4-a716-446655440000",
    workspaceId: "660e8400-e29b-41d4-a716-446655440001",
    snippet: "...matched text...",
  };

  it("accepts a valid result", () => {
    expect(() => SessionSearchResultSchema.parse(VALID_RESULT)).not.toThrow();
  });

  it("rejects an invalid sessionId", () => {
    expect(() => SessionSearchResultSchema.parse({ ...VALID_RESULT, sessionId: "not-a-uuid" })).toThrow();
  });

  it("rejects an invalid workspaceId", () => {
    expect(() => SessionSearchResultSchema.parse({ ...VALID_RESULT, workspaceId: "not-a-uuid" })).toThrow();
  });

  it("rejects a missing snippet", () => {
    const { snippet: _omit, ...withoutSnippet } = VALID_RESULT;
    expect(() => SessionSearchResultSchema.parse(withoutSnippet)).toThrow();
  });
});
