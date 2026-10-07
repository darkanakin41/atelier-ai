import { describe, it, expect, vi } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { sshCheckRows, testSshConnection } from "./sshConnectionTest";

describe("testSshConnection", () => {
  it("sends the alias as the host alongside the host's own fields", async () => {
    mockInvoke.mockResolvedValue("result");
    await testSshConnection(
      { alias: "prod", hostname: "10.0.0.1", user: "deploy", port: 2222, source: "manual", identityFile: "/keys/id" },
      "claude",
    );
    expect(mockInvoke).toHaveBeenCalledWith("test_ssh_connection", {
      host: "prod",
      hostname: "10.0.0.1",
      user: "deploy",
      port: 2222,
      source: "manual",
      identityFile: "/keys/id",
      agentBinary: "claude",
    });
  });
});

describe("sshCheckRows", () => {
  it("lists connection and agent checks, labelling the agent by its binary", () => {
    const rows = sshCheckRows(
      {
        identity: null,
        connection: { status: "pass", detail: "Authenticated without a prompt" },
        agent: { status: "fail", detail: "`claude` isn't on PATH in the login shell" },
      },
      "claude",
    );
    expect(rows.map((r) => [r.id, r.label])).toEqual([
      ["connection", "SSH connection"],
      ["agent", "claude on PATH"],
    ]);
    expect(rows[1].outcome).toEqual({ status: "fail", detail: "`claude` isn't on PATH in the login shell" });
  });

  it("puts the identity-file check first when one was tested", () => {
    const rows = sshCheckRows(
      {
        identity: { status: "fail", detail: "No such file: /k" },
        connection: { status: "skipped" },
        agent: { status: "skipped" },
      },
      "opencode",
    );
    expect(rows.map((r) => r.id)).toEqual(["identity", "connection", "agent"]);
    expect(rows[0].label).toBe("Identity file");
  });
});
