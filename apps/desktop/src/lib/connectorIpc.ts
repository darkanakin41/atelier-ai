import { invoke } from "@tauri-apps/api/core";
import type { ConnectorSyncOutcome } from "@/lib/agentSyncIpc";
import { secretNames, type AccountConnectors, type ConnectorDefinition } from "@/lib/connectors";
import type { MachineHost } from "@/lib/machineList";

export function readMachineConnectors(host: MachineHost, configDirs: string[]): Promise<AccountConnectors[]> {
  return invoke<AccountConnectors[]>("read_machine_connectors", { host: host ?? null, configDirs });
}

export function removeConnector(host: MachineHost, name: string, configDirs: string[]): Promise<ConnectorSyncOutcome> {
  return invoke<ConnectorSyncOutcome>("remove_connector", { host: host ?? null, name, configDirs });
}

// The value goes one way, into the OS keychain; nothing reads it back. Rust
// binds it to the definition's command or URL, and the sync sends it there only.
function setConnectorSecret(connector: ConnectorDefinition, key: string, value: string): Promise<void> {
  return invoke<void>("set_connector_secret", { connector, key, value });
}

export function deleteConnectorSecret(connector: string, key: string): Promise<void> {
  return invoke<void>("delete_connector_secret", { connector, key });
}

// unbound: stored for another command or URL, or before secrets were bound to one.
export type SecretStatus = "missing" | "stored" | "unbound";

// Secret name → whether the keychain holds a value for this definition's target.
export async function connectorSecretsStatus(connector: ConnectorDefinition): Promise<Record<string, SecretStatus>> {
  const keys = secretNames(connector);
  if (keys.length === 0) return {};
  const status = await invoke<SecretStatus[]>("connector_secrets_status", { connector });
  return Object.fromEntries(keys.map((key, i) => [key, status[i] ?? "missing"]));
}

// Call only after the catalog entry is saved: each value is bound to the entry's
// current command or URL, so storing first could bind it to a target the catalog lacks.
export async function updateConnectorSecrets(
  connector: ConnectorDefinition,
  values: Record<string, string>,
  removed: string[],
) {
  for (const [key, value] of Object.entries(values)) await setConnectorSecret(connector, key, value);
  for (const key of removed) await deleteConnectorSecret(connector.name, key);
}
