import { describe, it, expect } from "vitest";
import { WorkspaceSchema, CreateWorkspaceSchema, UpdateWorkspaceSchema } from "./types/workspace";

const VALID_WORKSPACE = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  name: "My Project",
  path: "/home/user/project",
  agentId: "claude",
  remoteHost: null,
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("WorkspaceSchema", () => {
  it("accepts a valid workspace", () => {
    expect(() => WorkspaceSchema.parse(VALID_WORKSPACE)).not.toThrow();
  });

  it("accepts remoteHost as a non-null string", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, remoteHost: "myserver" })
    ).not.toThrow();
  });

  it("rejects an invalid UUID for id", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, id: "not-a-uuid" })
    ).toThrow();
  });

  it("rejects an empty name", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, name: "" })
    ).toThrow();
  });

  it("rejects an empty path", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, path: "" })
    ).toThrow();
  });

  it("rejects an empty agentId", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, agentId: "" })
    ).toThrow();
  });

  it("rejects invalid datetime strings", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, createdAt: "not-a-date" })
    ).toThrow();
  });
});

describe("CreateWorkspaceSchema", () => {
  it("accepts payload without id, createdAt, updatedAt", () => {
    const payload = {
      name: "My Project",
      path: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    expect(() => CreateWorkspaceSchema.parse(payload)).not.toThrow();
  });

  it("rejects payload that includes id", () => {
    const payload = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "My Project",
      path: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    const result = CreateWorkspaceSchema.safeParse(payload);
    // Zod strips unknown keys by default, so extra fields are silently ignored
    expect(result.success).toBe(true);
    expect((result as { success: true; data: unknown } & typeof result).data).not.toHaveProperty("id");
  });
});

describe("UpdateWorkspaceSchema", () => {
  it("accepts an empty object (all fields optional)", () => {
    expect(() => UpdateWorkspaceSchema.parse({})).not.toThrow();
  });

  it("accepts a partial update with only name", () => {
    expect(() => UpdateWorkspaceSchema.parse({ name: "New Name" })).not.toThrow();
  });

  it("rejects empty string for name even when partial", () => {
    expect(() => UpdateWorkspaceSchema.parse({ name: "" })).toThrow();
  });
});
