import { invoke } from "@tauri-apps/api/core";

export type AtelierConfig = {
  setup?: string;
  run?: string;
};

// Lives under the existing `.atelier/` directory (already used for tickets and
// already gitignored via write_ticket_file's ensure_gitignore_entry), rather
// than a bare `.atelier` file, so the two conventions don't collide.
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

export async function writeAtelierConfig(folder: string, config: AtelierConfig): Promise<void> {
  await invoke("write_ticket_file", {
    folder,
    relPath: CONFIG_REL_PATH,
    content: JSON.stringify(config, null, 2),
  });
}
