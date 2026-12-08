import { invoke } from "@tauri-apps/api/core";
import type { AgentSyncOutcome } from "@/lib/agentSyncIpc";
import type { AccountConnectors } from "@/lib/connectors";

// undefined host = this machine; configDir "" = the default ~/.claude account.
export function readMachineConnectors(host: string | undefined, configDirs: string[]): Promise<AccountConnectors[]> {
  return invoke<AccountConnectors[]>("read_machine_connectors", { host: host ?? null, configDirs });
}

export function removeConnector(host: string | undefined, name: string, configDirs: string[]): Promise<AgentSyncOutcome> {
  return invoke<AgentSyncOutcome>("remove_connector", { host: host ?? null, name, configDirs });
}

// The value goes one way, into the OS keychain; nothing reads it back.
export function setConnectorSecret(connector: string, key: string, value: string): Promise<void> {
  return invoke<void>("set_connector_secret", { connector, key, value });
}

export function deleteConnectorSecret(connector: string, key: string): Promise<void> {
  return invoke<void>("delete_connector_secret", { connector, key });
}

// key → whether the keychain holds a value for it.
export async function connectorSecretsStatus(connector: string, keys: string[]): Promise<Record<string, boolean>> {
  if (keys.length === 0) return {};
  const stored = await invoke<boolean[]>("connector_secrets_status", { connector, keys });
  return Object.fromEntries(keys.map((key, i) => [key, stored[i] === true]));
}

// Stores the typed values first, so a catalog entry never names a secret the
// keychain lacks because of a half-finished save.
export async function updateConnectorSecrets(connector: string, values: Record<string, string>, removed: string[]) {
  for (const [key, value] of Object.entries(values)) await setConnectorSecret(connector, key, value);
  for (const key of removed) await deleteConnectorSecret(connector, key);
}
