import { describe, expect, it } from "vitest";
import { lastPermissionModeOverride, resolveChatPermissionMode } from "./permissionMode";

describe("lastPermissionModeOverride", () => {
  it("returns null when extraArgs is undefined or empty", () => {
    expect(lastPermissionModeOverride(undefined)).toBeNull();
    expect(lastPermissionModeOverride("")).toBeNull();
  });

  it("returns null when extraArgs doesn't mention --permission-mode", () => {
    expect(lastPermissionModeOverride("--add-dir /tmp")).toBeNull();
  });

  it("extracts a space-separated --permission-mode value", () => {
    expect(lastPermissionModeOverride("--permission-mode bypassPermissions")).toBe("bypassPermissions");
  });

  it("extracts an =-separated --permission-mode value", () => {
    expect(lastPermissionModeOverride("--verbose --permission-mode=acceptEdits")).toBe("acceptEdits");
  });

  it("takes the last occurrence when repeated", () => {
    expect(lastPermissionModeOverride("--permission-mode acceptEdits --permission-mode plan")).toBe("plan");
  });
});

describe("resolveChatPermissionMode", () => {
  it("defaults to plan when not escalated and extraArgs has no override", () => {
    expect(resolveChatPermissionMode(undefined, false)).toBe("plan");
  });

  it("resolves to acceptEdits when escalated and extraArgs has no override", () => {
    expect(resolveChatPermissionMode(undefined, true)).toBe("acceptEdits");
  });

  it("an explicit extraArgs override wins over the plan default", () => {
    expect(resolveChatPermissionMode("--permission-mode bypassPermissions", false)).toBe("bypassPermissions");
  });

  it("an explicit extraArgs override wins over escalate too — the real, security-relevant precedence (buildChatCommand places chatFlags, carrying escalate's acceptEdits, BEFORE launchArgs, carrying any sticky extraArgs override, so a standing 'Bypass permissions' choice silently defeats a one-shot Approve & run's intended acceptEdits cap)", () => {
    expect(resolveChatPermissionMode("--permission-mode bypassPermissions", true)).toBe("bypassPermissions");
  });
});
