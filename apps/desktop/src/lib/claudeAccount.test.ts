import { describe, it, expect, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { accountDot, accountSummary, currentLoginDisplay, errorAccount, readAccount, type ClaudeAccount } from "./claudeAccount";

const ok: ClaudeAccount = {
  status: "ok",
  email: "x@y.z",
  organizationName: "Acme",
  displayName: "Jane",
};

describe("accountDot", () => {
  it("maps each status to a StatusDot status", () => {
    expect(accountDot("ok")).toBe("working");
    expect(accountDot("not_logged_in")).toBe("blocked");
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

describe("readAccount", () => {
  it("reads this machine locally and a host over SSH", async () => {
    invoke.mockResolvedValue(ok);
    await readAccount(undefined, "/c");
    expect(invoke).toHaveBeenLastCalledWith("read_local_claude_account", { configDir: "/c" });
    await readAccount("forge");
    expect(invoke).toHaveBeenLastCalledWith("read_remote_claude_account", { host: "forge", configDir: null });
  });
});

describe("currentLoginDisplay", () => {
  it("is a neutral placeholder while the read is pending", () => {
    expect(currentLoginDisplay(null)).toEqual({ dot: { status: "idle" }, placeholder: "Checking…" });
  });

  it("lists the identity of a signed-in account", () => {
    expect(currentLoginDisplay(ok)).toEqual({ dot: { status: "working" }, lines: ["x@y.z", "Acme", "Jane"], placeholder: "x@y.z" });
  });

  it("keeps the error detail for a failed read", () => {
    expect(currentLoginDisplay(errorAccount("ssh down"))).toEqual({
      dot: { status: "exited" },
      placeholder: "Connection failed",
      errorTooltip: "ssh down",
    });
  });

  it("summarises an account that is not signed in", () => {
    expect(currentLoginDisplay({ ...ok, status: "not_logged_in" })).toEqual({ dot: { status: "blocked" }, placeholder: "Not logged in" });
  });
});
