import { invoke } from "@tauri-apps/api/core";

export type AtelierConfig = {
  setup?: string;
  run?: string;
};

// Legacy per-folder config, superseded by the workspace store's setup/run
// fields (see WorkspaceConfigPanel). Read-only now — kept so existing
// `.atelier/config.json` files can be migrated into the workspace on first
// load; nothing writes this file anymore.
const CONFIG_REL_PATH = ".atelier/config.json";

function configPath(folder: string): string {
  return `${folder}/${CONFIG_REL_PATH}`;
}

export async function readAtelierConfig(folder: string): Promise<AtelierConfig> {
  try {
    const content = await invoke<string>("local_read_file", { path: configPath(folder) });
    const parsed = JSON.parse(content);
    if (!parsed || typeof parsed !== "object") return {};
    const { setup, run } = parsed as AtelierConfig;
    return {
      setup: typeof setup === "string" ? setup : undefined,
      run: typeof run === "string" ? run : undefined,
    };
  } catch {
    return {};
  }
}
