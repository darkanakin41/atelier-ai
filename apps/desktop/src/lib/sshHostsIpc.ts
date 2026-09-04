import { invoke } from "@tauri-apps/api/core";
import type { SshHost } from "@/lib/agents";

export function readSystemSshHosts(): Promise<SshHost[]> {
  return invoke<SshHost[]>("read_ssh_hosts");
}
