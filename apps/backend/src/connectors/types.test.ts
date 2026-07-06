import { describe, it, expect } from "vitest";
import { toConnectionContext } from "./types.js";

describe("toConnectionContext", () => {
  it("passes through a present email", () => {
    const ctx = toConnectionContext({
      baseUrl: "https://myorg.atlassian.net",
      token: "token123",
      email: "user@example.com",
    });
    expect(ctx).toEqual({
      baseUrl: "https://myorg.atlassian.net",
      token: "token123",
      email: "user@example.com",
    });
  });

  it("normalizes a null email to undefined", () => {
    const ctx = toConnectionContext({
      baseUrl: "https://gitlab.example.com",
      token: "glpat-secret",
      email: null,
    });
    expect(ctx.email).toBeUndefined();
    expect(ctx).toEqual({
      baseUrl: "https://gitlab.example.com",
      token: "glpat-secret",
      email: undefined,
    });
  });

  it("leaves email undefined when the field is absent", () => {
    const ctx = toConnectionContext({ baseUrl: "https://gitlab.example.com", token: "glpat-secret" });
    expect(ctx.email).toBeUndefined();
  });
});
