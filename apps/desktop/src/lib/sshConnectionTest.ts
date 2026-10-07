import { invoke } from "@tauri-apps/api/core";
import type { SshHost } from "@/lib/agents";

export type SshCheckOutcome =
  | { status: "pass"; detail: string }
  | { status: "fail"; detail: string }
  | { status: "skipped" };

export type SshConnectionTest = {
  identity: SshCheckOutcome | null;
  connection: SshCheckOutcome;
  agent: SshCheckOutcome;
};

export type SshCheckRow = { id: keyof SshConnectionTest; label: string; outcome: SshCheckOutcome };

export function sshCheckRows(result: SshConnectionTest, agentBinary: string): SshCheckRow[] {
  return [
    ...(result.identity ? [{ id: "identity" as const, label: "Identity file", outcome: result.identity }] : []),
    { id: "connection", label: "SSH connection", outcome: result.connection },
    { id: "agent", label: `${agentBinary} on PATH`, outcome: result.agent },
  ];
}

export function testSshConnection(
  { alias, hostname, user, port, source, identityFile }: SshHost,
  agentBinary: string,
): Promise<SshConnectionTest> {
  return invoke<SshConnectionTest>("test_ssh_connection", {
    host: alias,
    hostname,
    user,
    port,
    source,
    identityFile,
    agentBinary,
  });
}

export function validateSshIdentityFile(path: string): Promise<void> {
  return invoke<void>("validate_ssh_identity_file", { path });
}
