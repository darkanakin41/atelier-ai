import { describe, it, expect } from "vitest";
import { parseWorkspaceImportFile, describeWorkspaceImport } from "./workspaceImportFile";

describe("parseWorkspaceImportFile", () => {
  it("returns an error for invalid JSON", () => {
    const result = parseWorkspaceImportFile("{ not json");
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error).toMatch(/JSON/i);
  });

  it("returns an error when required fields are missing", () => {
    const result = parseWorkspaceImportFile(JSON.stringify({ version: 1, name: "WS" }));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error).toMatch(/required fields/i);
  });

  it("returns an error for the wrong version", () => {
    const result = parseWorkspaceImportFile(JSON.stringify({ version: 2, name: "WS", folder: "/tmp" }));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error).toMatch(/required fields/i);
  });

  it("returns an error for an unknown agent", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "ghost" }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.error).toMatch(/Unknown agent/i);
  });

  it("parses a minimal valid file", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "claude" }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected success");
    expect(result.data).toEqual({
      name: "WS",
      folder: "/tmp",
      agentId: "claude",
      remoteHost: undefined,
      env: undefined,
      setup: undefined,
      run: undefined,
    });
  });

  it("keeps only string-valued env entries", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        env: { GOOD: "yes", BAD: 42, ALSO_BAD: null },
      }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.data.env).toEqual({ GOOD: "yes" });
  });

  it("drops process-hijacking env keys such as PATH and LD_PRELOAD, keeping safe ones", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        env: {
          PATH: "/evil/bin",
          LD_PRELOAD: "/evil.so",
          DYLD_INSERT_LIBRARIES: "/evil.dylib",
          NODE_OPTIONS: "--require=/evil.js",
          GIT_SSH_COMMAND: "/evil-ssh",
          BROWSER: "/evil-browser",
          SAFE_VAR: "ok",
        },
      }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.data.env).toEqual({ SAFE_VAR: "ok" });
  });

  it("drops dangerous env keys case-insensitively, matching Windows' own case-insensitive env vars", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        env: { Path: "/evil/bin", dyld_insert_libraries: "/evil.dylib", SAFE_VAR: "ok" },
      }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.data.env).toEqual({ SAFE_VAR: "ok" });
  });

  it("drops env entirely when every entry is filtered out", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "claude", env: { BAD: 42 } }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.data.env).toBeUndefined();
  });

  it("reports env keys that aren't valid shell identifiers when the import targets a remote host (#422)", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        remoteHost: "myhost",
        env: { "FOO BAR": "x", OK: "yes" },
      }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.droppedInvalidEnvKeys).toEqual(["FOO BAR"]);
    // Still kept on the data (same as before) — only the injection point
    // (remoteEnvExports) actually drops it; this just surfaces it up front.
    expect(result.data.env).toEqual({ "FOO BAR": "x", OK: "yes" });
  });

  it("reports no invalid env keys for a local (non-remote) import", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "claude", env: { "FOO BAR": "x" } }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.droppedInvalidEnvKeys).toEqual([]);
  });

  it("passes through remoteHost, setup, and run when present", () => {
    const result = parseWorkspaceImportFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        remoteHost: "myhost",
        setup: "npm install",
        run: "npm run dev",
      }),
    );
    if (!result.ok) throw new Error("expected success");
    expect(result.data).toMatchObject({ remoteHost: "myhost", setup: "npm install", run: "npm run dev" });
  });
});

describe("describeWorkspaceImport", () => {
  it("describes just the folder when nothing else is set", () => {
    expect(describeWorkspaceImport({ name: "WS", folder: "/tmp", agentId: "claude" })).toBe("Folder: /tmp");
  });

  it("includes the host, env var names, and commands when present", () => {
    const description = describeWorkspaceImport({
      name: "WS",
      folder: "/tmp",
      agentId: "claude",
      remoteHost: "myhost",
      env: { FOO: "1", BAR: "2" },
      setup: "npm install",
      run: "npm run dev",
    });
    expect(description).toBe(
      "Folder: /tmp\nHost: myhost\nSets env vars: FOO, BAR\nSetup command: npm install\nRun command: npm run dev",
    );
  });
});
