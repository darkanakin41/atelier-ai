import { describe, it, expect } from "vitest";
import { accountDot, accountSummary, errorAccount, type ClaudeAccount } from "./claudeAccount";

const ok: ClaudeAccount = {
  status: "ok",
  email: "x@y.z",
  organizationName: "Acme",
  displayName: "Jane",
};

describe("accountDot", () => {
  it("maps each status to a StatusDot status", () => {
    expect(accountDot("ok")).toBe("running");
    expect(accountDot("not_logged_in")).toBe("waiting");
    expect(accountDot("not_installed")).toBe("idle");
    expect(accountDot("error")).toBe("exited");
  });
});

describe("accountSummary", () => {
  it("returns the email for ok", () => {
    expect(accountSummary(ok)).toBe("x@y.z");
  });
  it("returns human labels for the other states", () => {
    expect(accountSummary({ ...ok, status: "not_logged_in" })).toBe("Not logged in");
    expect(accountSummary({ ...ok, status: "not_installed" })).toBe("Claude Code not installed");
    expect(accountSummary({ ...ok, status: "error" })).toBe("Connection failed");
  });
});

describe("errorAccount", () => {
  it("builds an error account carrying the message", () => {
    const a = errorAccount("ssh: connect timeout");
    expect(a.status).toBe("error");
    expect(a.error).toBe("ssh: connect timeout");
    expect(a.email).toBeNull();
  });
});
