import { describe, it, expect, vi } from "vitest";
import { hostKeyFor, hasLiveAgentSessionsOnHost, shouldWarnAccountSwitch, confirmAccountSwitchIfNeeded } from "./accountSwitchWarning";
import { makeLeaf } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

describe("hostKeyFor", () => {
  it("returns 'local' when remoteHost is undefined", () => {
    expect(hostKeyFor(undefined)).toBe("local");
  });
  it("returns the remote host alias otherwise", () => {
    expect(hostKeyFor("prod")).toBe("prod");
  });
});

function layoutWith(sessionId: string, kind: "agent" | "terminal", status: "working" | "blocked" | "done" | "idle" | "exited"): WorkspaceLayout {
  return { root: makeLeaf({ sessionId, kind, status }), activeSessionId: sessionId };
}

describe("hasLiveAgentSessionsOnHost", () => {
  it("is true when an agent session on the same host is working", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "working") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(true);
  });

  it("is true when an agent session is blocked", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "blocked") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(true);
  });

  it("is true when the only agent session is done (PTY still alive)", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "done") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(true);
  });

  it("is true when the only agent session is idle (PTY still alive)", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "idle") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(true);
  });

  it("is false when the only agent session has exited", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "exited") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(false);
  });

  it("is false for a working terminal (not agent) session", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "terminal", "working") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(false);
  });

  it("ignores workspaces on a different host", () => {
    const workspaces = [{ id: "ws-1", remoteHost: "other-host" }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "working") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local")).toBe(false);
  });

  it("excludes the given workspace id", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    const layouts = { "ws-1": layoutWith("s1", "agent", "working") };
    expect(hasLiveAgentSessionsOnHost(workspaces, layouts, "local", "ws-1")).toBe(false);
  });

  it("is false when a workspace has no layout yet", () => {
    const workspaces = [{ id: "ws-1", remoteHost: undefined }];
    expect(hasLiveAgentSessionsOnHost(workspaces, {}, "local")).toBe(false);
  });
});

describe("shouldWarnAccountSwitch", () => {
  it("warns when the target differs from the host's active account and another session is live", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: "acc-2",
        hostActiveAccount: { local: "acc-1" },
        hasLiveSessionsOnHost: true,
      }),
    ).toBe(true);
  });

  it("does not warn when no target account is selected", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: undefined,
        hostActiveAccount: { local: "acc-1" },
        hasLiveSessionsOnHost: true,
      }),
    ).toBe(false);
  });

  it("warns on the first switch on a host with no recorded active account yet", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: "acc-2",
        hostActiveAccount: {},
        hasLiveSessionsOnHost: true,
      }),
    ).toBe(true);
  });

  it("does not warn on the first switch on a host with no live sessions", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: "acc-2",
        hostActiveAccount: {},
        hasLiveSessionsOnHost: false,
      }),
    ).toBe(false);
  });

  it("does not warn when re-selecting the currently active account", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: "acc-1",
        hostActiveAccount: { local: "acc-1" },
        hasLiveSessionsOnHost: true,
      }),
    ).toBe(false);
  });

  it("does not warn when no other session is live on that host", () => {
    expect(
      shouldWarnAccountSwitch({
        hostKey: "local",
        targetAccountId: "acc-2",
        hostActiveAccount: { local: "acc-1" },
        hasLiveSessionsOnHost: false,
      }),
    ).toBe(false);
  });
});

describe("confirmAccountSwitchIfNeeded", () => {
  it("resolves true without calling confirm when no warning is needed", async () => {
    const confirm = vi.fn();
    const result = await confirmAccountSwitchIfNeeded({
      hostKey: "local",
      targetAccountId: "acc-1",
      hostActiveAccount: { local: "acc-1" },
      hasLiveSessionsOnHost: true,
      confirm,
    });
    expect(result).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("calls confirm and returns true when the user accepts a needed switch", async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const result = await confirmAccountSwitchIfNeeded({
      hostKey: "local",
      targetAccountId: "acc-2",
      hostActiveAccount: { local: "acc-1" },
      hasLiveSessionsOnHost: true,
      confirm,
    });
    expect(result).toBe(true);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Switch Claude identity on this machine?",
        confirmLabel: "Switch anyway",
        destructive: true,
      }),
    );
  });

  it("calls confirm and returns false when the user declines a needed switch", async () => {
    const confirm = vi.fn().mockResolvedValue(false);
    const result = await confirmAccountSwitchIfNeeded({
      hostKey: "local",
      targetAccountId: "acc-2",
      hostActiveAccount: { local: "acc-1" },
      hasLiveSessionsOnHost: true,
      confirm,
    });
    expect(result).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
