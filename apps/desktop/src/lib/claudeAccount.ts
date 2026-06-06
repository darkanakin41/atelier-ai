import { invoke } from "@tauri-apps/api/core";

export type AccountStatus = "ok" | "not_logged_in" | "not_installed" | "error";

export type ClaudeAccount = {
  status: AccountStatus;
  email: string | null;
  organizationName: string | null;
  displayName: string | null;
  error?: string | null;
};

export type MachineRow = {
  id: string;
  label: string;
  state: "pending" | "resolved";
  account: ClaudeAccount | null;
};

export function readLocalAccount(): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_local_claude_account");
}

export function readRemoteAccount(host: string): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_remote_claude_account", { host });
}

export function errorAccount(message: string): ClaudeAccount {
  return {
    status: "error",
    email: null,
    organizationName: null,
    displayName: null,
    error: message,
  };
}

export function accountDot(
  status: AccountStatus,
): "working" | "blocked" | "idle" | "exited" {
  switch (status) {
    case "ok":
      return "working";
    case "not_logged_in":
      return "blocked";
    case "not_installed":
      return "idle";
    case "error":
      return "exited";
  }
}

export function accountSummary(account: ClaudeAccount): string {
  switch (account.status) {
    case "ok":
      return account.email ?? "";
    case "not_logged_in":
      return "Not logged in";
    case "not_installed":
      return "Claude Code not installed";
    case "error":
      return "Connection failed";
  }
}
