import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const openDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const mockStore = vi.hoisted(() => ({
  create: vi.fn(() => Promise.resolve("new-id")),
  open: vi.fn(),
}));
const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn(() => Promise.resolve("p1")));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

import { ImportWorkspaceButton } from "./ImportWorkspaceButton";

function setFile(content: string) {
  openDialog.mockResolvedValue("/path/ws.json");
  invoke.mockResolvedValue(content);
}

beforeEach(() => {
  invoke.mockReset();
  openDialog.mockReset();
  toastError.mockReset();
  mockStore.create.mockReset().mockResolvedValue("new-id");
  mockStore.open.mockReset();
  mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p1");
});

function clickImport() {
  render(<ImportWorkspaceButton />);
  fireEvent.click(screen.getByRole("button", { name: "Import workspace" }));
}

describe("ImportWorkspaceButton", () => {
  it("shows an error toast and does not create on invalid JSON", async () => {
    setFile("{ not json");
    clickImport();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][1]).toMatchObject({ description: expect.stringMatching(/JSON/i) });
    expect(mockStore.create).not.toHaveBeenCalled();
  });

  it("shows an error toast and does not create when required fields are missing", async () => {
    setFile(JSON.stringify({ version: 1, name: "WS" })); // no folder
    clickImport();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][1]).toMatchObject({ description: expect.stringMatching(/required fields/i) });
    expect(mockStore.create).not.toHaveBeenCalled();
  });

  it("shows an error toast and does not create when agentId is unknown", async () => {
    setFile(JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "ghost" }));
    clickImport();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastError.mock.calls[0][1]).toMatchObject({ description: expect.stringMatching(/Unknown agent/i) });
    expect(mockStore.create).not.toHaveBeenCalled();
  });

  it("creates and opens the workspace on a valid file, coercing env to string values", async () => {
    setFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        remoteHost: "myhost",
        env: { GOOD: "yes", BAD: 42, ALSO_BAD: null },
      }),
    );
    clickImport();
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(mockStore.create).toHaveBeenCalledWith({
      name: "WS",
      folder: "/tmp",
      agentId: "claude",
      remoteHost: "myhost",
      projectId: "p1",
      env: { GOOD: "yes" },
    });
    await waitFor(() => expect(mockStore.open).toHaveBeenCalledWith("new-id"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("passes through setup and run commands when present", async () => {
    setFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        setup: "npm install",
        run: "npm run dev",
      }),
    );
    clickImport();
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(mockStore.create).toHaveBeenCalledWith({
      name: "WS",
      folder: "/tmp",
      agentId: "claude",
      remoteHost: undefined,
      projectId: "p1",
      env: undefined,
      setup: "npm install",
      run: "npm run dev",
    });
  });

  it("passes env: undefined when every entry is filtered out", async () => {
    setFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        env: { BAD: 42, ALSO_BAD: null },
      }),
    );
    clickImport();
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(mockStore.create).toHaveBeenCalledWith({
      name: "WS",
      folder: "/tmp",
      agentId: "claude",
      remoteHost: undefined,
      projectId: "p1",
      env: undefined,
    });
  });
});
