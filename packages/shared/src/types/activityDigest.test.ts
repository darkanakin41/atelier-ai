import { describe, it, expect } from "vitest";
import { ActivityDigestQuerySchema, ActivityCategorySchema, ActivityDigestEntrySchema } from "./activityDigest";

describe("ActivityDigestQuerySchema", () => {
  it("accepts a valid ISO datetime", () => {
    expect(() => ActivityDigestQuerySchema.parse({ since: "2024-01-01T00:00:00.000Z" })).not.toThrow();
  });

  it("rejects a non-datetime string", () => {
    expect(() => ActivityDigestQuerySchema.parse({ since: "not-a-date" })).toThrow();
  });

  it("rejects a missing since", () => {
    expect(() => ActivityDigestQuerySchema.parse({})).toThrow();
  });
});

describe("ActivityCategorySchema", () => {
  it("accepts each valid category", () => {
    for (const category of ["finished", "errored", "awaitingInput"]) {
      expect(() => ActivityCategorySchema.parse(category)).not.toThrow();
    }
  });

  it("rejects an unknown category", () => {
    expect(() => ActivityCategorySchema.parse("blocked")).toThrow();
  });
});

const VALID_ENTRY = {
  sessionId: "550e8400-e29b-41d4-a716-446655440000",
  workspaceId: "550e8400-e29b-41d4-a716-446655440001",
  workspaceName: "atelier-ai",
  machineId: "550e8400-e29b-41d4-a716-446655440002",
  machineName: "Work laptop",
  category: "finished",
  startedAt: "2024-01-01T00:00:00.000Z",
  exitedAt: "2024-01-01T01:00:00.000Z",
  exitCode: 0,
  lastEventAt: "2024-01-01T00:59:00.000Z",
};

describe("ActivityDigestEntrySchema", () => {
  it("accepts a valid finished entry", () => {
    expect(() => ActivityDigestEntrySchema.parse(VALID_ENTRY)).not.toThrow();
  });

  it("accepts null machineId/machineName (unowned session)", () => {
    expect(() =>
      ActivityDigestEntrySchema.parse({ ...VALID_ENTRY, machineId: null, machineName: null }),
    ).not.toThrow();
  });

  it("accepts null exitedAt/exitCode/lastEventAt (still-open session)", () => {
    expect(() =>
      ActivityDigestEntrySchema.parse({
        ...VALID_ENTRY,
        category: "awaitingInput",
        exitedAt: null,
        exitCode: null,
        lastEventAt: null,
      }),
    ).not.toThrow();
  });

  it("rejects an invalid category", () => {
    expect(() => ActivityDigestEntrySchema.parse({ ...VALID_ENTRY, category: "unknown" })).toThrow();
  });

  it("rejects an invalid sessionId UUID", () => {
    expect(() => ActivityDigestEntrySchema.parse({ ...VALID_ENTRY, sessionId: "not-a-uuid" })).toThrow();
  });

  it("rejects a missing workspaceName", () => {
    const { workspaceName: _omit, ...withoutName } = VALID_ENTRY;
    expect(() => ActivityDigestEntrySchema.parse(withoutName)).toThrow();
  });
});
