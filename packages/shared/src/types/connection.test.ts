import { describe, it, expect } from "vitest";
import {
  ConnectionSchema,
  CreateConnectionSchema,
  UpdateConnectionSchema,
  ProviderSchema,
} from "./connection.js";

const id = "11111111-1111-4111-8111-111111111111";

describe("ProviderSchema", () => {
  it("accepts gitlab", () => {
    expect(ProviderSchema.parse("gitlab")).toBe("gitlab");
  });

  it("rejects an unknown provider", () => {
    expect(() => ProviderSchema.parse("jira")).toThrow();
  });
});

describe("ConnectionSchema", () => {
  const base = {
    id,
    name: "Work GitLab",
    provider: "gitlab",
    baseUrl: "https://gitlab.example.com",
    createdAt: "2026-06-08T00:00:00.000Z",
    updatedAt: "2026-06-08T00:00:00.000Z",
  };

  it("accepts a valid connection", () => {
    expect(ConnectionSchema.parse(base)).toEqual(base);
  });

  it("never carries a token (strips it from the returned shape)", () => {
    const parsed = ConnectionSchema.parse({ ...base, token: "glpat-secret" });
    expect(parsed).not.toHaveProperty("token");
  });

  it("rejects a non-URL baseUrl", () => {
    expect(() => ConnectionSchema.parse({ ...base, baseUrl: "gitlab" })).toThrow();
  });

  it("rejects an empty name", () => {
    expect(() => ConnectionSchema.parse({ ...base, name: "" })).toThrow();
  });

  it("rejects a non-UUID id", () => {
    expect(() => ConnectionSchema.parse({ ...base, id: "not-a-uuid" })).toThrow();
  });

  it("rejects a date-only createdAt (datetime requires a time component)", () => {
    expect(() => ConnectionSchema.parse({ ...base, createdAt: "2026-06-08" })).toThrow();
  });
});

describe("CreateConnectionSchema", () => {
  const base = {
    id,
    name: "Work GitLab",
    provider: "gitlab",
    baseUrl: "https://gitlab.example.com",
    token: "glpat-secret",
  };

  it("accepts a create payload carrying a token", () => {
    expect(CreateConnectionSchema.parse(base).token).toBe("glpat-secret");
  });

  it("requires a token", () => {
    const { token: _omit, ...withoutToken } = base;
    expect(() => CreateConnectionSchema.parse(withoutToken)).toThrow();
  });

  it("rejects an empty token", () => {
    expect(() => CreateConnectionSchema.parse({ ...base, token: "" })).toThrow();
  });

  it("requires an id (client mints the UUID)", () => {
    const { id: _omit, ...withoutId } = base;
    expect(() => CreateConnectionSchema.parse(withoutId)).toThrow();
  });
});

describe("UpdateConnectionSchema", () => {
  it("accepts an empty patch", () => {
    expect(UpdateConnectionSchema.parse({})).toEqual({});
  });

  it("accepts a token-only patch", () => {
    expect(UpdateConnectionSchema.parse({ token: "glpat-new" })).toEqual({ token: "glpat-new" });
  });

  it("rejects an unknown provider in a patch", () => {
    expect(() => UpdateConnectionSchema.parse({ provider: "linear" })).toThrow();
  });

  it("rejects an empty token in a patch (min(1) survives .partial())", () => {
    expect(() => UpdateConnectionSchema.parse({ token: "" })).toThrow();
  });
});
