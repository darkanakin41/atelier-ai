import { createHash } from "node:crypto";
import type { SkillFile } from "@atelier/shared";

function u64le(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

export function hashSkillFiles(files: SkillFile[]): string {
  const sorted = [...files].sort((a, b) =>
    a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0,
  );
  const h = createHash("sha256");
  for (const f of sorted) {
    const rel = Buffer.from(f.relPath, "utf8");
    const content = Buffer.from(f.content, "base64");
    h.update(u64le(rel.length));
    h.update(rel);
    h.update(u64le(content.length));
    h.update(content);
  }
  return h.digest("hex");
}
