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

  it("accepts provider 'jira'", () => {
    expect(ProviderSchema.safeParse("jira").success).toBe(true);
  });

  it("accepts provider 'github'", () => {
    expect(ProviderSchema.safeParse("github").success).toBe(true);
  });

  it("rejects an unknown provider", () => {
    expect(() => ProviderSchema.parse("bitbucket")).toThrow();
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

  it("accepts a Jira CreateConnection with email", () => {
    const result = CreateConnectionSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Work Jira",
      provider: "jira",
      baseUrl: "https://myorg.atlassian.net",
      token: "my-api-token",
      email: "user@example.com",
    });
    expect(result.success).toBe(true);
  });

  it("accepts a GitLab CreateConnection without email", () => {
    const result = CreateConnectionSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000002",
      name: "Work GitLab",
      provider: "gitlab",
      baseUrl: "https://gitlab.example.com",
      token: "my-pat",
    });
    expect(result.success).toBe(true);
  });

  it("rejects an invalid email on CreateConnection", () => {
    const result = CreateConnectionSchema.safeParse({
      id: "00000000-0000-4000-8000-000000000003",
      name: "Bad Jira",
      provider: "jira",
      baseUrl: "https://myorg.atlassian.net",
      token: "tok",
      email: "not-an-email",
    });
    expect(result.success).toBe(false);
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

  it("accepts a valid email", () => {
    expect(CreateConnectionSchema.parse({ ...base, email: "user@example.com" }).email).toBe(
      "user@example.com",
    );
  });

  it("accepts no email (optional)", () => {
    expect(CreateConnectionSchema.parse(base).email).toBeUndefined();
  });

  it("rejects a malformed email", () => {
    expect(() => CreateConnectionSchema.parse({ ...base, email: "not-an-email" })).toThrow();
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
