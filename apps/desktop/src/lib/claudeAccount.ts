import { invoke } from "@tauri-apps/api/core";

export type AccountStatus = "ok" | "not_logged_in" | "not_installed" | "error";

export type ClaudeAccount = {
  status: AccountStatus;
  email: string | null;
  organizationName: string | null;
  displayName: string | null;
  error?: string | null;
};

// configDir: a ClaudeProfile's CLAUDE_CONFIG_DIR; omitted = the host default login.
export function readLocalAccount(configDir?: string): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_local_claude_account", { configDir: configDir ?? null });
}

export function readRemoteAccount(host: string, configDir?: string): Promise<ClaudeAccount> {
  return invoke<ClaudeAccount>("read_remote_claude_account", { host, configDir: configDir ?? null });
}

// undefined host = this machine.
export function readAccount(host: string | undefined, configDir?: string): Promise<ClaudeAccount> {
  return host ? readRemoteAccount(host, configDir) : readLocalAccount(configDir);
}

export type CurrentLoginDisplay = {
  dot: { status: "working" | "blocked" | "idle" | "exited" };
  lines?: string[];
  placeholder: string;
  errorTooltip?: string;
};

// null account = the read has not answered yet.
export function currentLoginDisplay(account: ClaudeAccount | null): CurrentLoginDisplay {
  if (!account) return { dot: { status: "idle" }, placeholder: "Checking…" };
  const display: CurrentLoginDisplay = { dot: { status: accountDot(account.status) }, placeholder: accountSummary(account) };
  if (account.status === "ok") {
    display.lines = [account.email, account.organizationName, account.displayName].filter((v): v is string => !!v);
  }
  if (account.status === "error" && account.error) display.errorTooltip = account.error;
  return display;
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
