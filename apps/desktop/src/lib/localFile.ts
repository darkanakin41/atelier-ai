import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export function readFileContent(path: string, remoteHost?: string): Promise<string> {
  const [cmd, args] = localOrRemote(remoteHost, "local_read_file", "remote_read_file", { path });
  return invoke<string>(cmd, args);
}

export function readFileContentBinary(path: string, remoteHost?: string): Promise<string> {
  const [cmd, args] = localOrRemote(remoteHost, "local_read_file_binary", "remote_read_file_binary", { path });
  return invoke<string>(cmd, args);
}

export function writeTextFile(path: string, content: string): Promise<void> {
  return invoke("write_text_file", { path, content });
}

export function writeBinaryFile(path: string, base64Data: string): Promise<void> {
  return invoke("write_binary_file", { path, base64Data });
}

export function writeAtelierBinaryFile(
  folder: string,
  relPath: string,
  base64Data: string,
  remoteHost?: string,
): Promise<string> {
  const [cmd, args] = localOrRemote(remoteHost, "write_atelier_binary_file", "remote_write_atelier_binary_file", {
    folder,
    relPath,
    base64Data,
  });
  return invoke<string>(cmd, args);
}
