import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const openDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));

const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, warning: toastWarning } }));

const mockStore = vi.hoisted(() => ({
  create: vi.fn(() => Promise.resolve("new-id")),
  open: vi.fn(),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockStore) => unknown) => sel(mockStore),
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
  toastWarning.mockReset();
  mockStore.create.mockReset().mockResolvedValue("new-id");
  mockStore.open.mockReset();
});

function clickImport() {
  render(<ImportWorkspaceButton projectId="p1" />);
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

  it("scopes the imported workspace to the projectId prop, regardless of the file's folder", async () => {
    setFile(JSON.stringify({ version: 1, name: "WS", folder: "/some/other/folder", agentId: "claude" }));
    render(<ImportWorkspaceButton projectId="p2" />);
    fireEvent.click(screen.getByRole("button", { name: "Import workspace" }));
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(mockStore.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p2" }));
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

  it("warns about env keys that aren't valid shell identifiers for a remote import (#422)", async () => {
    setFile(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/tmp",
        agentId: "claude",
        remoteHost: "myhost",
        env: { "FOO BAR": "x", OK: "yes" },
      }),
    );
    clickImport();
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(toastWarning).toHaveBeenCalledWith(
      expect.stringMatching(/invalid environment variable/i),
      expect.objectContaining({ description: expect.stringContaining("FOO BAR") }),
    );
  });

  it("does not warn when every env key is a valid shell identifier", async () => {
    setFile(
      JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "claude", remoteHost: "myhost", env: { OK: "yes" } }),
    );
    clickImport();
    await waitFor(() => expect(mockStore.create).toHaveBeenCalled());
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it("shows an error toast and does not open a workspace when the dialog or file read fails", async () => {
    openDialog.mockRejectedValue(new Error("dialog closed"));
    clickImport();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not import workspace"));
    expect(mockStore.create).not.toHaveBeenCalled();
    expect(mockStore.open).not.toHaveBeenCalled();
  });

  it("shows an error toast and does not open a workspace when creating it fails", async () => {
    setFile(JSON.stringify({ version: 1, name: "WS", folder: "/tmp", agentId: "claude" }));
    mockStore.create.mockRejectedValue(new Error("disk full"));
    clickImport();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not import workspace"));
    expect(mockStore.open).not.toHaveBeenCalled();
  });
});
