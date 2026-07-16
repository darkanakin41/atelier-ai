import { invoke } from "@tauri-apps/api/core";

export type AccountMeta = {
  id: string;
  label: string;
  email: string | null;
  organizationName: string | null;
  displayName: string | null;
  createdAt: string;
};

export function listLocalAccounts(): Promise<AccountMeta[]> {
  return invoke<AccountMeta[]>("list_local_accounts");
}

export function listRemoteAccounts(host: string): Promise<AccountMeta[]> {
  return invoke<AccountMeta[]>("list_remote_accounts", { host });
}

export function createLocalAccount(id: string, label: string): Promise<void> {
  return invoke("create_local_account", { id, label });
}

export function createRemoteAccount(host: string, id: string, label: string): Promise<void> {
  return invoke("create_remote_account", { host, id, label });
}

export function snapshotLocalAccount(id: string): Promise<AccountMeta> {
  return invoke<AccountMeta>("snapshot_local_account", { id });
}

export function snapshotRemoteAccount(host: string, id: string): Promise<AccountMeta> {
  return invoke<AccountMeta>("snapshot_remote_account", { host, id });
}

export function deleteLocalAccount(id: string): Promise<void> {
  return invoke("delete_local_account", { id });
}

export function deleteRemoteAccount(host: string, id: string): Promise<void> {
  return invoke("delete_remote_account", { host, id });
}

export function activateLocalAccount(id: string): Promise<void> {
  return invoke("activate_local_account", { id });
}

export function activateRemoteAccount(host: string, id: string): Promise<void> {
  return invoke("activate_remote_account", { host, id });
}
