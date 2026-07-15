// Returns the lowercased extension (no dot), or null for a dotfile
// (".gitignore") or a name with no extension ("Makefile", "Dockerfile").
export function getFileExtension(filename: string): string | null {
  const lower = filename.toLowerCase();
  const dotIndex = lower.lastIndexOf(".");
  if (dotIndex <= 0) return null;
  return lower.slice(dotIndex + 1);
}
