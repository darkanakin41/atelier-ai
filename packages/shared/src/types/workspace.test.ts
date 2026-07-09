import { describe, it, expect } from "vitest";
import { WorkspaceSchema, CreateWorkspaceSchema, UpdateWorkspaceSchema } from "./workspace";

const VALID_WORKSPACE = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  name: "My Project",
  folder: "/home/user/project",
  agentId: "claude",
  remoteHost: null,
  homeMachineId: null,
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

  it("accepts homeMachineId as a valid UUID", () => {
    expect(() =>
      WorkspaceSchema.parse({
        ...VALID_WORKSPACE,
        homeMachineId: "660e8400-e29b-41d4-a716-446655440001",
      })
    ).not.toThrow();
  });

  it("rejects an invalid UUID for homeMachineId", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, homeMachineId: "not-a-uuid" })
    ).toThrow();
  });

  it("rejects a missing homeMachineId", () => {
    const { homeMachineId: _omit, ...withoutHomeMachineId } = VALID_WORKSPACE;
    expect(() => WorkspaceSchema.parse(withoutHomeMachineId)).toThrow();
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

  it("rejects an empty folder", () => {
    expect(() =>
      WorkspaceSchema.parse({ ...VALID_WORKSPACE, folder: "" })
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
  it("accepts a full create payload with client-generated id", () => {
    const payload = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    expect(() => CreateWorkspaceSchema.parse(payload)).not.toThrow();
  });

  it("rejects payload without id (client must mint UUID)", () => {
    const payload = {
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    expect(() => CreateWorkspaceSchema.parse(payload)).toThrow();
  });

  it("rejects an invalid UUID for id", () => {
    const payload = {
      id: "not-a-uuid",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    expect(() => CreateWorkspaceSchema.parse(payload)).toThrow();
  });

  it("defaults homeMachineId to undefined when omitted (existing callers keep working)", () => {
    const payload = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
    };
    expect(CreateWorkspaceSchema.parse(payload).homeMachineId).toBeUndefined();
  });

  it("accepts an explicit homeMachineId", () => {
    const payload = {
      id: "550e8400-e29b-41d4-a716-446655440000",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      remoteHost: null,
      homeMachineId: "660e8400-e29b-41d4-a716-446655440001",
    };
    expect(CreateWorkspaceSchema.parse(payload).homeMachineId).toBe(
      "660e8400-e29b-41d4-a716-446655440001",
    );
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

  it("does not include id (id cannot be updated)", () => {
    const result = UpdateWorkspaceSchema.safeParse({ id: "550e8400-e29b-41d4-a716-446655440000", name: "Test" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty("id");
    }
  });
});
