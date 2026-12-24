export function basename(path: string): string {
  const normalized = path.replace(/[/\\]+$/, "");
  const parts = normalized.split(/[/\\]/);
  return parts[parts.length - 1] ?? "";
}

export function splitPath(path: string): { name: string; directory: string } {
  const name = basename(path);
  return { name, directory: path.slice(0, -name.length - 1) };
}
