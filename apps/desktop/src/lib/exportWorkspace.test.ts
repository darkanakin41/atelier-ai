import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Workspace } from "@/store/workspaces";

const mockInvoke = vi.fn();
const mockSave = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (...args: unknown[]) => mockSave(...args) }));

import { exportWorkspace } from "./exportWorkspace";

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
  it("writes the workspace as JSON to the chosen path", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    await exportWorkspace(makeWorkspace({ remoteHost: "myhost", env: { FOO: "bar" } }));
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

  it("defaults remoteHost/env/setup/run when absent from the workspace", async () => {
    mockSave.mockResolvedValue("/home/user/export.atelier.json");
    await exportWorkspace(makeWorkspace());
    const call = mockInvoke.mock.calls[0][1] as { content: string };
    const written = JSON.parse(call.content);
    expect(written.remoteHost).toBeNull();
    expect(written.env).toEqual({});
    expect(written.setup).toBeNull();
    expect(written.run).toBeNull();
  });

  it("does nothing when the save dialog is cancelled", async () => {
    mockSave.mockResolvedValue(null);
    await exportWorkspace(makeWorkspace());
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
