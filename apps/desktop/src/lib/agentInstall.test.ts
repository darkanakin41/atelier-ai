import { describe, it, expect, vi } from "vitest";
import { LINUX_USER_AGENT } from "@/test/userAgents";
import { AGENTS, type AgentId } from "@/lib/agents";
import {
  agentDocsUrl,
  installHint,
  isValidVersion,
  machinePlatform,
  pinDisablesAutoUpdater,
  syncCommand,
  versionRulesFor,
} from "./agentInstall";

const IDS = Object.keys(AGENTS) as AgentId[];

describe("agent recipes", () => {
  it.each(IDS)("gives %s an https docs link and at least Latest", (id) => {
    expect(agentDocsUrl(id)).toMatch(/^https:\/\//);
    expect(versionRulesFor(id)).toContain("latest");
  });

  it("offers Stable only where the vendor installer has a stable channel", () => {
    expect(versionRulesFor("claude")).toEqual(["latest", "stable", "pinned"]);
    expect(versionRulesFor("opencode")).toEqual(["latest", "pinned"]);
  });

  it("only pins Claude Code with the auto-updater turned off", () => {
    expect(pinDisablesAutoUpdater("claude")).toBe(true);
    expect(pinDisablesAutoUpdater("opencode")).toBe(false);
  });
});

describe("syncCommand", () => {
  it("installs Claude Code with the native installer for each rule", () => {
    expect(syncCommand("claude", "install", { kind: "latest" }, "posix")).toBe(
      "curl -fsSL https://claude.ai/install.sh | bash",
    );
    expect(syncCommand("claude", "install", { kind: "stable" }, "posix")).toBe(
      "curl -fsSL https://claude.ai/install.sh | bash -s stable",
    );
    expect(syncCommand("claude", "install", { kind: "pinned", version: "2.1.40" }, "posix")).toBe(
      "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40",
    );
    expect(syncCommand("claude", "install", { kind: "pinned", version: "2.1.40" }, "windows")).toBe(
      "& ([scriptblock]::Create((irm https://claude.ai/install.ps1))) 2.1.40",
    );
  });

  it("updates Latest with the agent's own update command and re-runs the installer otherwise", () => {
    expect(syncCommand("claude", "update", { kind: "latest" }, "posix")).toBe("claude update");
    expect(syncCommand("claude", "update", { kind: "stable" }, "posix")).toBe(
      "curl -fsSL https://claude.ai/install.sh | bash -s stable",
    );
    expect(syncCommand("opencode", "update", { kind: "latest" }, "posix")).toBe(
      "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path",
    );
    expect(syncCommand("opencode", "install", { kind: "pinned", version: "0.15.2" }, "posix")).toBe(
      "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path --version 0.15.2",
    );
  });

  it("has no command where the vendor has no installer Atelier can run", () => {
    expect(syncCommand("opencode", "install", { kind: "latest" }, "windows")).toBeNull();
    expect(syncCommand("codex", "install", { kind: "latest" }, "posix")).toBeNull();
    expect(syncCommand("opencode", "install", { kind: "stable" }, "posix")).toBeNull();
  });

  it("has no command for a pinned version that is not a plain version", () => {
    expect(syncCommand("claude", "install", { kind: "pinned", version: "2.1; rm -rf ~" }, "posix")).toBeNull();
    expect(syncCommand("claude", "install", { kind: "pinned", version: "" }, "posix")).toBeNull();
  });
});

describe("isValidVersion", () => {
  it.each(["2.1.40", "0.15", "1.0.0-rc.1", "1.2.3.4"])("accepts %s", (v) => expect(isValidVersion(v)).toBe(true));
  it.each(["", "2", "v2.1.0", "2.1.0 --force", "2..1", "1.0.0-", "1.2.3.4.5"])("rejects %s", (v) =>
    expect(isValidVersion(v)).toBe(false),
  );
});

describe("installHint", () => {
  it("gives the native installer where there is one", () => {
    expect(installHint("claude", "posix")).toEqual({
      command: "curl -fsSL https://claude.ai/install.sh | bash",
      docsUrl: "https://code.claude.com/docs/en/setup",
    });
    expect(installHint("claude", "windows").command).toBe("irm https://claude.ai/install.ps1 | iex");
  });

  it("falls back to the manual command, then to the docs link alone", () => {
    expect(installHint("codex", "posix").command).toBe("npm install -g @openai/codex");
    expect(installHint("opencode", "windows")).toEqual({ command: null, docsUrl: "https://opencode.ai/docs" });
  });
});

describe("machinePlatform", () => {
  it("is windows for this machine in the Windows webview and posix for any SSH host", () => {
    expect(machinePlatform(undefined)).toBe("windows");
    expect(machinePlatform("forge")).toBe("posix");
  });

  it("is posix for this machine off Windows", () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValueOnce(LINUX_USER_AGENT);
    expect(machinePlatform(undefined)).toBe("posix");
  });
});
