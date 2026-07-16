import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import {
  listLocalAccounts,
  listRemoteAccounts,
  createLocalAccount,
  createRemoteAccount,
  snapshotLocalAccount,
  snapshotRemoteAccount,
  deleteLocalAccount,
  deleteRemoteAccount,
  activateLocalAccount,
  activateRemoteAccount,
} from "./claudeAccounts";

beforeEach(() => {
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue(undefined);
});

describe("claudeAccounts wrappers", () => {
  it("listLocalAccounts calls list_local_accounts with no args", () => {
    listLocalAccounts();
    expect(mockInvoke).toHaveBeenCalledWith("list_local_accounts");
  });

  it("listRemoteAccounts passes host", () => {
    listRemoteAccounts("prod");
    expect(mockInvoke).toHaveBeenCalledWith("list_remote_accounts", { host: "prod" });
  });

  it("createLocalAccount passes id and label", () => {
    createLocalAccount("id-1", "Work");
    expect(mockInvoke).toHaveBeenCalledWith("create_local_account", { id: "id-1", label: "Work" });
  });

  it("createRemoteAccount passes host, id and label", () => {
    createRemoteAccount("prod", "id-1", "Work");
    expect(mockInvoke).toHaveBeenCalledWith("create_remote_account", { host: "prod", id: "id-1", label: "Work" });
  });

  it("snapshotLocalAccount passes id", () => {
    snapshotLocalAccount("id-1");
    expect(mockInvoke).toHaveBeenCalledWith("snapshot_local_account", { id: "id-1" });
  });

  it("snapshotRemoteAccount passes host and id", () => {
    snapshotRemoteAccount("prod", "id-1");
    expect(mockInvoke).toHaveBeenCalledWith("snapshot_remote_account", { host: "prod", id: "id-1" });
  });

  it("deleteLocalAccount passes id", () => {
    deleteLocalAccount("id-1");
    expect(mockInvoke).toHaveBeenCalledWith("delete_local_account", { id: "id-1" });
  });

  it("deleteRemoteAccount passes host and id", () => {
    deleteRemoteAccount("prod", "id-1");
    expect(mockInvoke).toHaveBeenCalledWith("delete_remote_account", { host: "prod", id: "id-1" });
  });

  it("activateLocalAccount passes id", () => {
    activateLocalAccount("id-1");
    expect(mockInvoke).toHaveBeenCalledWith("activate_local_account", { id: "id-1" });
  });

  it("activateRemoteAccount passes host and id", () => {
    activateRemoteAccount("prod", "id-1");
    expect(mockInvoke).toHaveBeenCalledWith("activate_remote_account", { host: "prod", id: "id-1" });
  });
});
