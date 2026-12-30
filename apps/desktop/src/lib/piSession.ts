import { invoke } from "@tauri-apps/api/core";

const PI_SESSION_ID_PATTERN = /^[0-9a-f-]{8,64}$/i;

/** The newest Pi session of a folder on this machine. Its id goes into a command line. */
export async function discoverPiSession(cwd: string): Promise<string | undefined> {
  const id = await invoke<string | null>("discover_pi_session", { cwd });
  return id && PI_SESSION_ID_PATTERN.test(id) ? id : undefined;
}
