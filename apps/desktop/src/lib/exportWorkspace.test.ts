import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Workspace } from "@/store/workspaces";

const mockInvoke = vi.fn();
const mockSave = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (...args: unknown[]) => mockSave(...args) }));

import { exportWorkspace, confirmAndExportWorkspace } from "./exportWorkspace";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: 1000,
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockInvoke.mockClear();
  mockSave.mockClear();
});

describe("exportWorkspace", () => {
  it("writes the workspace as JSON to the chosen path, including env when includeEnv is true", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    await exportWorkspace(makeWorkspace({ remoteHost: "myhost", env: { FOO: "bar" } }), true);
    expect(mockSave).toHaveBeenCalledWith({
      defaultPath: "My Project.atelier.json",
      filters: [{ name: "Atelier Workspace", extensions: ["json"] }],
    });
    expect(mockInvoke).toHaveBeenCalledWith("write_text_file", {
      path: "/home/user/export.atelier.json",
      content: JSON.stringify(
        {
          version: 1,
          name: "My Project",
          folder: "/home/user/project",
          agentId: "claude",
          remoteHost: "myhost",
          env: { FOO: "bar" },
          setup: null,
          run: null,
        },
        null,
        2,
      ),
    });
  });

  it("omits env from the written file when includeEnv is false, even if the workspace has env configured (#406)", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    await exportWorkspace(makeWorkspace({ env: { SECRET_KEY: "sk-abc123" } }), false);
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    const written = JSON.parse(call.content);
    expect(written.env).toEqual({});
    expect(call.content).not.toContain("sk-abc123");
  });

  it("defaults remoteHost/setup/run when absent from the workspace", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    await exportWorkspace(makeWorkspace(), true);
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    const written = JSON.parse(call.content);
    expect(written.remoteHost).toBeNull();
    expect(written.env).toEqual({});
    expect(written.setup).toBeNull();
    expect(written.run).toBeNull();
  });

  it("does nothing when the save dialog is cancelled", async () => {
    mockSave.mockResolvedValue(null);
    await exportWorkspace(makeWorkspace(), true);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

describe("confirmAndExportWorkspace", () => {
  it("does not prompt, and exports without env, when the workspace has no env configured", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    const confirm = vi.fn();
    await confirmAndExportWorkspace(makeWorkspace(), confirm);
    expect(confirm).not.toHaveBeenCalled();
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    expect(JSON.parse(call.content).env).toEqual({});
  });

  it("prompts and includes env when the workspace has env configured and the user confirms", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    const confirm = vi.fn().mockResolvedValue(true);
    await confirmAndExportWorkspace(makeWorkspace({ env: { FOO: "bar" } }), confirm);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "Include", cancelLabel: "Exclude" }),
    );
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    expect(JSON.parse(call.content).env).toEqual({ FOO: "bar" });
  });

  it("prompts and excludes env when the workspace has env configured but the user declines (#406)", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    const confirm = vi.fn().mockResolvedValue(false);
    await confirmAndExportWorkspace(makeWorkspace({ env: { SECRET_KEY: "sk-abc123" } }), confirm);
    expect(confirm).toHaveBeenCalledOnce();
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    expect(call.content).not.toContain("sk-abc123");
    expect(JSON.parse(call.content).env).toEqual({});
  });
});
