# Server-side Skills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store full Claude Code skill folders on the backend, show a name-keyed merge of server + local (user and project) skills in a new `skills` drawer tab, and install/update/upload them from a per-skill detail screen.

**Architecture:** Three layers. (1) Backend: two Drizzle tables (`skills`, `skill_files`) + a `/skills` Fastify route. (2) Rust/Tauri: commands to enumerate, read, and write skill trees on the local or remote (SSH) filesystem, plus a content-hash that matches the backend byte-for-byte. (3) Desktop React: a `skills` Zustand store, a pure merge/badge function, and `SkillList` / `SkillDetail` UI in the right drawer.

**Tech Stack:** Drizzle + PostgreSQL + Fastify (backend), Rust + `portable-pty`/`sha2` + Tauri (desktop native), React 19 + Zustand + Tailwind + Vitest (frontend), Zod (shared).

**Spec:** `docs/superpowers/specs/2026-06-01-server-side-skills-design.md`

---

## Canonical content-hash algorithm (read first — both TS and Rust implement this identically)

Given a skill's files, each `{ relPath: string, content: bytes }`:

1. Sort files ascending by `relPath` (byte/codepoint order).
2. Create a SHA-256 hasher.
3. For each file, in sorted order, feed exactly: `u64_LE(len(relPath_utf8))` ‖ `relPath_utf8` ‖ `u64_LE(len(content))` ‖ `content`.
4. Output the lowercase hex digest.

`mode` is **not** hashed. Length-prefixing (not `0x00` separators) makes the encoding unambiguous even when content contains NUL bytes. This supersedes the `0x00`-separator sketch in the spec.

---

## File structure

**Created:**
- `packages/shared/src/types/skill.ts` — Zod schemas + types for skills.
- `packages/shared/src/skill.test.ts` — schema tests.
- `packages/shared/src/fixtures/skillHashVector.json` — shared hash test vector (single source of truth for TS↔Rust parity).
- `apps/backend/src/lib/skillHash.ts` — TS content-hash.
- `apps/backend/src/lib/skillHash.test.ts` — hash test (asserts the fixture vector).
- `apps/backend/src/routes/skills.ts` — `/skills` routes.
- `apps/backend/src/routes/skills.test.ts` — route tests.
- `apps/desktop/src-tauri/src/commands/skills.rs` — Rust hash + skill-tree read/write (local + remote).
- `apps/desktop/src/lib/mergeSkills.ts` — pure merge + badge derivation.
- `apps/desktop/src/lib/mergeSkills.test.ts` — merge tests.
- `apps/desktop/src/store/skills.ts` — Zustand skills store.
- `apps/desktop/src/store/skills.test.ts` — store tests.
- `apps/desktop/src/components/atoms/SkillBadge.tsx` + `.test.tsx`
- `apps/desktop/src/components/molecules/SkillRow.tsx` + `.test.tsx`
- `apps/desktop/src/components/organisms/SkillList.tsx` + `.test.tsx`
- `apps/desktop/src/components/organisms/SkillDetail.tsx` + `.test.tsx`

**Modified:**
- `packages/shared/src/index.ts` — export `./types/skill.js`.
- `apps/backend/src/db/schema.ts` — add `skills`, `skillFiles` tables.
- `apps/backend/src/index.ts` — register `skillRoutes`.
- `apps/desktop/src-tauri/src/commands/mod.rs` — `pub mod skills;`
- `apps/desktop/src-tauri/src/lib.rs` — register the new commands.
- `apps/desktop/src-tauri/Cargo.toml` — add `sha2`, `base64`.
- `apps/desktop/src/lib/backendClient.ts` — add skill methods.
- `apps/desktop/src/components/WorkspacePanel.tsx` — add the `skills` tab.

---

## Task 1: Shared Zod schemas

**Files:**
- Create: `packages/shared/src/types/skill.ts`
- Create: `packages/shared/src/skill.test.ts`
- Modify: `packages/shared/src/index.ts`

- [ ] **Step 1: Write the failing test**

`packages/shared/src/skill.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import {
  SkillFileSchema,
  SkillSchema,
  SkillTreeSchema,
  CreateSkillSchema,
} from "./types/skill.js";

const file = { relPath: "SKILL.md", content: "aGVsbG8=", mode: 420 };
const skill = {
  id: "00000000-0000-0000-0000-000000000001",
  name: "pdf-tools",
  description: "Extract & fill PDF forms",
  contentHash: "abc123",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("SkillFileSchema", () => {
  it("accepts a file with mode", () => {
    expect(SkillFileSchema.parse(file)).toEqual(file);
  });
  it("accepts a file without mode (optional)", () => {
    const { mode, ...noMode } = file;
    expect(SkillFileSchema.parse(noMode)).toEqual(noMode);
  });
  it("rejects an empty relPath", () => {
    expect(() => SkillFileSchema.parse({ ...file, relPath: "" })).toThrow();
  });
  it("rejects a non-string content", () => {
    expect(() => SkillFileSchema.parse({ ...file, content: 123 })).toThrow();
  });
});

describe("SkillSchema", () => {
  it("accepts a valid skill", () => {
    expect(SkillSchema.parse(skill)).toEqual(skill);
  });
  it("rejects a non-uuid id", () => {
    expect(() => SkillSchema.parse({ ...skill, id: "nope" })).toThrow();
  });
  it("rejects an empty name", () => {
    expect(() => SkillSchema.parse({ ...skill, name: "" })).toThrow();
  });
});

describe("SkillTreeSchema", () => {
  it("accepts a skill with files", () => {
    expect(SkillTreeSchema.parse({ ...skill, files: [file] }).files).toHaveLength(1);
  });
});

describe("CreateSkillSchema", () => {
  it("accepts a create payload", () => {
    expect(CreateSkillSchema.parse({ name: "x", description: "d", files: [file] })).toBeTruthy();
  });
  it("rejects an empty files array", () => {
    expect(() => CreateSkillSchema.parse({ name: "x", description: "d", files: [] })).toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/shared test skill`
Expected: FAIL — cannot find `./types/skill.js`.

- [ ] **Step 3: Write the schemas**

`packages/shared/src/types/skill.ts`:
```ts
import { z } from "zod";

export const SkillFileSchema = z.object({
  relPath: z.string().min(1),
  content: z.string(), // base64-encoded file bytes
  mode: z.number().int().optional(),
});

export const SkillSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  description: z.string(),
  contentHash: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const SkillTreeSchema = SkillSchema.extend({
  files: z.array(SkillFileSchema),
});

export const CreateSkillSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  files: z.array(SkillFileSchema).min(1),
});

export type SkillFile = z.infer<typeof SkillFileSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type SkillTree = z.infer<typeof SkillTreeSchema>;
export type CreateSkill = z.infer<typeof CreateSkillSchema>;
```

- [ ] **Step 4: Export from the package index**

`packages/shared/src/index.ts` — add at the end:
```ts
export * from "./types/skill.js";
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @atelier/shared test skill`
Expected: PASS (all cases).

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/types/skill.ts packages/shared/src/skill.test.ts packages/shared/src/index.ts
git commit -m "feat(shared): add skill zod schemas"
```

---

## Task 2: Shared hash test vector

A single JSON fixture both the TS and Rust hash tests assert against, guaranteeing parity. The `expectedHash` is generated once with the TS implementation (Task 3) — so this task creates the input, and Task 3, Step 4 fills in `expectedHash`.

**Files:**
- Create: `packages/shared/src/fixtures/skillHashVector.json`

- [ ] **Step 1: Create the fixture (input only for now)**

`packages/shared/src/fixtures/skillHashVector.json`:
```json
{
  "files": [
    { "relPath": "SKILL.md", "content": "LS0tCm5hbWU6IHBkZi10b29scwotLS0KYm9keQo=" },
    { "relPath": "references/notes.md", "content": "aGVsbG8gd29ybGQ=" }
  ],
  "expectedHash": "FILL_IN_TASK_3"
}
```

(The two `content` values are base64 for a small `SKILL.md` and `hello world`.)

- [ ] **Step 2: Commit**

```bash
git add packages/shared/src/fixtures/skillHashVector.json
git commit -m "chore(shared): add skill hash test vector input"
```

---

## Task 3: Backend content-hash

**Files:**
- Create: `apps/backend/src/lib/skillHash.ts`
- Create: `apps/backend/src/lib/skillHash.test.ts`
- Modify: `packages/shared/src/fixtures/skillHashVector.json` (fill `expectedHash`)

- [ ] **Step 1: Write the failing test**

`apps/backend/src/lib/skillHash.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { hashSkillFiles } from "./skillHash.js";
import vector from "../../../../packages/shared/src/fixtures/skillHashVector.json" with { type: "json" };

describe("hashSkillFiles", () => {
  it("is order-independent (sorts by relPath)", () => {
    const a = hashSkillFiles(vector.files);
    const b = hashSkillFiles([...vector.files].reverse());
    expect(a).toBe(b);
  });

  it("changes when content changes", () => {
    const mutated = [{ ...vector.files[0], content: "ZGlmZmVyZW50" }, vector.files[1]];
    expect(hashSkillFiles(mutated)).not.toBe(hashSkillFiles(vector.files));
  });

  it("matches the committed fixture vector", () => {
    expect(hashSkillFiles(vector.files)).toBe(vector.expectedHash);
  });

  it("is a 64-char lowercase hex string", () => {
    expect(hashSkillFiles(vector.files)).toMatch(/^[0-9a-f]{64}$/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test skillHash`
Expected: FAIL — cannot find `./skillHash.js`.

- [ ] **Step 3: Write the implementation**

`apps/backend/src/lib/skillHash.ts`:
```ts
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
```

- [ ] **Step 4: Generate and pin the fixture hash**

Run this one-liner from the repo root, then paste the printed value into `skillHashVector.json`'s `expectedHash`:
```bash
node --input-type=module -e "import {createHash} from 'node:crypto'; import v from './packages/shared/src/fixtures/skillHashVector.json' with {type:'json'}; const u=n=>{const b=Buffer.alloc(8);b.writeBigUInt64LE(BigInt(n));return b;}; const s=[...v.files].sort((a,b)=>a.relPath<b.relPath?-1:1); const h=createHash('sha256'); for(const f of s){const r=Buffer.from(f.relPath,'utf8');const c=Buffer.from(f.content,'base64');h.update(u(r.length));h.update(r);h.update(u(c.length));h.update(c);} console.log(h.digest('hex'));"
```
Replace `"FILL_IN_TASK_3"` with the printed 64-char hex.

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test skillHash`
Expected: PASS (all four cases).

- [ ] **Step 6: Commit**

```bash
git add apps/backend/src/lib/skillHash.ts apps/backend/src/lib/skillHash.test.ts packages/shared/src/fixtures/skillHashVector.json
git commit -m "feat(backend): add skill content-hash + pin parity vector"
```

---

## Task 4: Backend DB schema

**Files:**
- Modify: `apps/backend/src/db/schema.ts`

- [ ] **Step 1: Add the tables**

Append to `apps/backend/src/db/schema.ts` (the `bytea` custom type already exists at the top of the file — reuse it):
```ts
export const skills = pgTable("skills", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  description: text("description").notNull(),
  contentHash: text("content_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const skillFiles = pgTable("skill_files", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  skillId: uuid("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
  relPath: text("rel_path").notNull(),
  content: bytea("content").notNull(),
  mode: integer("mode"),
});
```

- [ ] **Step 2: Generate the migration**

Run: `pnpm --filter @atelier/backend drizzle-kit generate`
Expected: a new SQL migration file under the backend's migrations dir creating both tables. (If the project applies migrations via `drizzle-kit push` in dev, run that instead — check `apps/backend/package.json` scripts.)

- [ ] **Step 3: Verify the schema compiles**

Run: `pnpm --filter @atelier/backend typecheck`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add apps/backend/src/db/schema.ts apps/backend/drizzle
git commit -m "feat(backend): add skills + skill_files tables"
```

---

## Task 5: Backend /skills routes

**Files:**
- Create: `apps/backend/src/routes/skills.ts`
- Create: `apps/backend/src/routes/skills.test.ts`
- Modify: `apps/backend/src/index.ts`

- [ ] **Step 1: Write the failing test**

`apps/backend/src/routes/skills.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { skillRoutes } from "./skills.js";

const mockDb = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  query: { skills: { findFirst: vi.fn() } },
}));
vi.mock("../db/client.js", () => ({ db: mockDb }));

const sampleSkill = {
  id: "00000000-0000-0000-0000-000000000001",
  name: "pdf-tools",
  description: "Extract & fill PDF forms",
  contentHash: "abc",
  createdAt: "2024-01-01T00:00:00.000Z",
  updatedAt: "2024-01-01T00:00:00.000Z",
};

describe("skillRoutes", () => {
  let app: ReturnType<typeof Fastify>;
  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ logger: false });
    await app.register(skillRoutes);
    await app.ready();
  });
  afterEach(async () => { await app.close(); });

  describe("GET /skills", () => {
    it("returns the list", async () => {
      const chain = { from: vi.fn(), orderBy: vi.fn() };
      chain.from.mockReturnValue(chain);
      chain.orderBy.mockResolvedValue([sampleSkill]);
      mockDb.select.mockReturnValue(chain);

      const res = await app.inject({ method: "GET", url: "/skills" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual([sampleSkill]);
    });
  });

  describe("POST /skills", () => {
    const body = {
      name: "pdf-tools",
      description: "Extract & fill PDF forms",
      files: [{ relPath: "SKILL.md", content: "aGVsbG8=" }],
    };

    it("returns 409 when the name already exists", async () => {
      mockDb.query.skills.findFirst.mockResolvedValue(sampleSkill);
      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "skill already exists" });
    });

    it("creates the skill and its files, returns 201", async () => {
      mockDb.query.skills.findFirst.mockResolvedValue(undefined);
      const created = { ...sampleSkill };
      const skillChain = { values: vi.fn(), returning: vi.fn() };
      skillChain.values.mockReturnValue(skillChain);
      skillChain.returning.mockResolvedValue([created]);
      const filesChain = { values: vi.fn().mockResolvedValue(undefined) };
      mockDb.insert.mockReturnValueOnce(skillChain).mockReturnValueOnce(filesChain);

      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: "pdf-tools" });
      expect(skillChain.values).toHaveBeenCalledWith(
        expect.objectContaining({ name: "pdf-tools", contentHash: expect.any(String) }),
      );
      expect(filesChain.values).toHaveBeenCalledWith([
        expect.objectContaining({ relPath: "SKILL.md", skillId: created.id }),
      ]);
    });

    it("returns 500 on an invalid body (empty files)", async () => {
      const res = await app.inject({
        method: "POST", url: "/skills",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ name: "x", description: "d", files: [] }),
      });
      expect(res.statusCode).toBe(500);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @atelier/backend test routes/skills`
Expected: FAIL — cannot find `./skills.js`.

- [ ] **Step 3: Write the routes**

`apps/backend/src/routes/skills.ts`:
```ts
import type { FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { db } from "../db/client.js";
import { skills, skillFiles } from "../db/schema.js";
import { CreateSkillSchema } from "@atelier/shared";
import { hashSkillFiles } from "../lib/skillHash.js";

export async function skillRoutes(app: FastifyInstance) {
  app.get("/skills", async () => {
    return db.select().from(skills).orderBy(skills.name);
  });

  app.get<{ Params: { name: string } }>("/skills/:name", async (req, reply) => {
    const skill = await db.query.skills.findFirst({
      where: eq(skills.name, req.params.name),
    });
    if (!skill) return reply.status(404).send({ error: "not found" });
    const files = await db.select().from(skillFiles).where(eq(skillFiles.skillId, skill.id));
    return {
      ...skill,
      files: files.map((f) => ({
        relPath: f.relPath,
        content: f.content.toString("base64"),
        mode: f.mode ?? undefined,
      })),
    };
  });

  app.post("/skills", async (req, reply) => {
    const body = CreateSkillSchema.parse(req.body);
    const existing = await db.query.skills.findFirst({ where: eq(skills.name, body.name) });
    if (existing) return reply.status(409).send({ error: "skill already exists" });

    const contentHash = hashSkillFiles(body.files);
    const [created] = await db
      .insert(skills)
      .values({ name: body.name, description: body.description, contentHash })
      .returning();
    await db.insert(skillFiles).values(
      body.files.map((f) => ({
        skillId: created.id,
        relPath: f.relPath,
        content: Buffer.from(f.content, "base64"),
        mode: f.mode ?? null,
      })),
    );
    return reply.status(201).send(created);
  });
}
```

Note: `GET /skills/:name` uses `db.query.skills.findFirst`, which requires Drizzle relational queries to be enabled (the `db` client must be created with a `schema`). If the existing `db/client.ts` doesn't pass `{ schema }`, use `db.select().from(skills).where(eq(skills.name, ...)).limit(1)` instead — check `apps/backend/src/db/client.ts` first and match whichever query style it already supports.

- [ ] **Step 4: Register the route**

`apps/backend/src/index.ts` — add the import and registration alongside the others:
```ts
import { skillRoutes } from "./routes/skills.js";
// ...
await app.register(skillRoutes);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @atelier/backend test routes/skills`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/backend/src/routes/skills.ts apps/backend/src/routes/skills.test.ts apps/backend/src/index.ts
git commit -m "feat(backend): add /skills routes"
```

---

## Task 6: Rust dependencies + content-hash with parity test

**Files:**
- Modify: `apps/desktop/src-tauri/Cargo.toml`
- Create: `apps/desktop/src-tauri/src/commands/skills.rs`
- Modify: `apps/desktop/src-tauri/src/commands/mod.rs`

- [ ] **Step 1: Add dependencies**

In `apps/desktop/src-tauri/Cargo.toml` under `[dependencies]`:
```toml
sha2 = "0.10"
base64 = "0.22"
```

- [ ] **Step 2: Write the failing parity test + hash skeleton**

Create `apps/desktop/src-tauri/src/commands/skills.rs`:
```rust
use sha2::{Digest, Sha256};

/// Canonical skill content-hash — MUST match apps/backend/src/lib/skillHash.ts.
/// For each file sorted by rel_path: u64_LE(len(rel)) ‖ rel ‖ u64_LE(len(content)) ‖ content.
pub fn hash_skill_files(files: &[(String, Vec<u8>)]) -> String {
    let mut sorted: Vec<&(String, Vec<u8>)> = files.iter().collect();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    let mut h = Sha256::new();
    for (rel, content) in sorted {
        h.update((rel.len() as u64).to_le_bytes());
        h.update(rel.as_bytes());
        h.update((content.len() as u64).to_le_bytes());
        h.update(content);
    }
    format!("{:x}", h.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde_json::Value;

    // Single source of truth shared with the backend TS test.
    const VECTOR: &str =
        include_str!("../../../../../packages/shared/src/fixtures/skillHashVector.json");

    #[test]
    fn matches_shared_fixture_vector() {
        let v: Value = serde_json::from_str(VECTOR).unwrap();
        let files: Vec<(String, Vec<u8>)> = v["files"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| {
                let rel = f["relPath"].as_str().unwrap().to_string();
                let content = STANDARD.decode(f["content"].as_str().unwrap()).unwrap();
                (rel, content)
            })
            .collect();
        assert_eq!(hash_skill_files(&files), v["expectedHash"].as_str().unwrap());
    }

    #[test]
    fn is_order_independent() {
        let a = vec![("a.md".to_string(), b"x".to_vec()), ("b.md".to_string(), b"y".to_vec())];
        let mut b = a.clone();
        b.reverse();
        assert_eq!(hash_skill_files(&a), hash_skill_files(&b));
    }
}
```

Confirm the `include_str!` relative path resolves from `apps/desktop/src-tauri/src/commands/` to the repo-root fixture; adjust the number of `../` if the test fails to compile.

- [ ] **Step 3: Register the module**

`apps/desktop/src-tauri/src/commands/mod.rs` — add:
```rust
pub mod skills;
```

- [ ] **Step 4: Run the test**

Run: `cargo test -p atelier --lib commands::skills` (from `apps/desktop/src-tauri/`; substitute the actual crate name from `Cargo.toml` if different).
Expected: PASS — `matches_shared_fixture_vector` confirms TS↔Rust parity, `is_order_independent` confirms sorting.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src-tauri/Cargo.toml apps/desktop/src-tauri/src/commands/skills.rs apps/desktop/src-tauri/src/commands/mod.rs
git commit -m "feat(desktop): add rust skill content-hash with backend parity test"
```

---

## Task 7: Rust local skill commands (enumerate / read tree / write tree)

A skill lives at `<base>/.claude/skills/<name>/`, where `<base>` is the user home (`~`) for user-scope or the workspace folder for project-scope. Enumerate returns one entry per `(name, scope)` with its description (parsed from `SKILL.md` frontmatter) and content-hash.

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/skills.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

- [ ] **Step 1: Write failing tests for the pure helpers**

Add to the `tests` module in `apps/desktop/src-tauri/src/commands/skills.rs`:
```rust
    #[test]
    fn parses_description_from_frontmatter() {
        let md = "---\nname: pdf-tools\ndescription: Extract & fill PDF forms\n---\nbody\n";
        assert_eq!(parse_skill_description(md), "Extract & fill PDF forms");
    }

    #[test]
    fn returns_empty_description_when_absent() {
        assert_eq!(parse_skill_description("no frontmatter here"), "");
    }
```

- [ ] **Step 2: Run to verify failure**

Run: `cargo test -p atelier --lib commands::skills` (from `apps/desktop/src-tauri/`).
Expected: FAIL — `parse_skill_description` not found.

- [ ] **Step 3: Implement the helpers + types + commands**

Add to `apps/desktop/src-tauri/src/commands/skills.rs` (top-level, outside `tests`):
```rust
use crate::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct LocalSkill {
    pub name: String,
    pub scope: String, // "user" | "project"
    pub description: String,
    pub hash: String,
}

#[derive(Serialize, Deserialize)]
pub struct SkillFilePayload {
    pub rel_path: String,
    pub content: String, // base64
    pub mode: Option<u32>,
}

/// Pulls the `description:` line out of YAML frontmatter; "" when missing.
pub fn parse_skill_description(md: &str) -> String {
    let mut lines = md.lines();
    if lines.next().map(|l| l.trim()) != Some("---") {
        return String::new();
    }
    for line in lines {
        let t = line.trim();
        if t == "---" {
            break;
        }
        if let Some(rest) = t.strip_prefix("description:") {
            return rest.trim().trim_matches('"').to_string();
        }
    }
    String::new()
}

fn skills_root(base: &Path) -> PathBuf {
    base.join(".claude").join("skills")
}

/// Recursively collect (rel_path, bytes) for every file under `dir`, rel to `dir`.
fn read_tree(dir: &Path) -> Vec<(String, Vec<u8>)> {
    fn walk(root: &Path, cur: &Path, out: &mut Vec<(String, Vec<u8>)>) {
        let Ok(entries) = std::fs::read_dir(cur) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                walk(root, &p, out);
            } else if let Ok(bytes) = std::fs::read(&p) {
                if let Ok(rel) = p.strip_prefix(root) {
                    out.push((rel.to_string_lossy().replace('\\', "/"), bytes));
                }
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out
}

fn enumerate_scope(base: &Path, scope: &str) -> Vec<LocalSkill> {
    let root = skills_root(base);
    let Ok(entries) = std::fs::read_dir(&root) else { return vec![] };
    let mut skills = Vec::new();
    for e in entries.flatten() {
        let dir = e.path();
        if !dir.is_dir() {
            continue;
        }
        let name = e.file_name().to_string_lossy().to_string();
        let files = read_tree(&dir);
        if files.is_empty() {
            continue;
        }
        let description = files
            .iter()
            .find(|(rel, _)| rel == "SKILL.md")
            .map(|(_, b)| parse_skill_description(&String::from_utf8_lossy(b)))
            .unwrap_or_default();
        skills.push(LocalSkill {
            name,
            scope: scope.to_string(),
            description,
            hash: hash_skill_files(&files),
        });
    }
    skills
}

fn home_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
}

#[tauri::command]
pub async fn read_local_skills(folder: String) -> Vec<LocalSkill> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = enumerate_scope(&home_dir(), "user");
        out.extend(enumerate_scope(Path::new(&folder), "project"));
        out
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn read_local_skill_tree(folder: String, scope: String, name: String) -> Result<Vec<SkillFilePayload>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = if scope == "user" { home_dir() } else { PathBuf::from(&folder) };
        let dir = skills_root(&base).join(&name);
        let files = read_tree(&dir);
        if files.is_empty() {
            return Err(AppError::io(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "skill not found",
            )));
        }
        Ok(files
            .into_iter()
            .map(|(rel_path, bytes)| SkillFilePayload {
                rel_path,
                content: STANDARD.encode(bytes),
                mode: None,
            })
            .collect())
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn write_local_skill_tree(folder: String, scope: String, name: String, files: Vec<SkillFilePayload>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = if scope == "user" { home_dir() } else { PathBuf::from(&folder) };
        let dir = skills_root(&base).join(&name);
        // Overwrite: remove any existing tree first so updates don't leave orphans.
        let _ = std::fs::remove_dir_all(&dir);
        for f in files {
            let bytes = STANDARD.decode(&f.content).map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
            let target = dir.join(&f.rel_path);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(AppError::io)?;
            }
            std::fs::write(&target, bytes).map_err(AppError::io)?;
        }
        Ok(())
    })
    .await
    .map_err(AppError::io)?
}
```

Add `dirs = "5"` to `Cargo.toml` `[dependencies]` if not already present.

- [ ] **Step 4: Register the commands**

`apps/desktop/src-tauri/src/lib.rs` — add inside `generate_handler![...]`:
```rust
            commands::skills::read_local_skills,
            commands::skills::read_local_skill_tree,
            commands::skills::write_local_skill_tree,
```

- [ ] **Step 5: Run tests + build**

Run: `cargo test -p atelier --lib commands::skills` then `cargo check -p atelier` (from `apps/desktop/src-tauri/`).
Expected: tests PASS, `cargo check` clean.

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/skills.rs apps/desktop/src-tauri/src/lib.rs apps/desktop/src-tauri/Cargo.toml
git commit -m "feat(desktop): add local skill enumerate/read/write commands"
```

---

## Task 8: Rust remote (SSH) skill commands

Mirror the local commands over SSH, following the `read_remote_*` pattern (`ssh_command()` with the same connect options). Remote `~` is the remote user's home; project scope uses the workspace folder on the remote host.

**Files:**
- Modify: `apps/desktop/src-tauri/src/commands/skills.rs`
- Modify: `apps/desktop/src-tauri/src/lib.rs`

- [ ] **Step 1: Implement remote enumerate + read + write**

Add to `apps/desktop/src-tauri/src/commands/skills.rs`:
```rust
use crate::commands::ssh::ssh_command;

fn ssh_run(host: &str, remote_cmd: &str) -> Result<Vec<u8>, AppError> {
    let output = ssh_command()
        .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
               "-o", "StrictHostKeyChecking=accept-new", host, remote_cmd])
        .output()
        .map_err(AppError::io)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(AppError::ssh(if stderr.is_empty() {
            format!("ssh exited with status {}", output.status)
        } else { stderr }));
    }
    Ok(output.stdout)
}

// Lists "<scope>\t<name>\t<base64 SKILL.md or empty>" rows for one base dir.
fn remote_enumerate_cmd(base_expr: &str, scope: &str) -> String {
    format!(
        "for d in {base}/.claude/skills/*/; do [ -d \"$d\" ] || continue; n=$(basename \"$d\"); \
         s=\"\"; [ -f \"$d/SKILL.md\" ] && s=$(base64 -w0 \"$d/SKILL.md\" 2>/dev/null || base64 \"$d/SKILL.md\"); \
         printf '{scope}\\t%s\\t%s\\n' \"$n\" \"$s\"; done",
        base = base_expr, scope = scope,
    )
}

#[tauri::command]
pub async fn read_remote_skills(host: String, folder: String) -> Result<Vec<LocalSkill>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe = folder.replace('\'', "'\\''");
        // We can hash remote trees properly only by pulling every file; for the LIST
        // we instead tar+sha the whole skill dir remotely so the hash matches the
        // canonical algorithm. Simpler + parity-safe: pull each tree and hash locally.
        let mut out = Vec::new();
        for (base_expr, scope) in [("$HOME".to_string(), "user"), (format!("'{}'", safe), "project")] {
            let cmd = format!(
                "for d in {base}/.claude/skills/*/; do [ -d \"$d\" ] || continue; basename \"$d\"; done",
                base = base_expr,
            );
            let stdout = match ssh_run(&host, &cmd) { Ok(o) => o, Err(_) => continue };
            for name in String::from_utf8_lossy(&stdout).lines() {
                let name = name.trim();
                if name.is_empty() { continue; }
                let files = remote_read_tree(&host, &base_expr, name)?;
                if files.is_empty() { continue; }
                let description = files.iter()
                    .find(|(rel, _)| rel == "SKILL.md")
                    .map(|(_, b)| parse_skill_description(&String::from_utf8_lossy(b)))
                    .unwrap_or_default();
                out.push(LocalSkill {
                    name: name.to_string(),
                    scope: scope.to_string(),
                    description,
                    hash: hash_skill_files(&files),
                });
            }
        }
        Ok(out)
    })
    .await
    .map_err(AppError::io)?
}

// Pulls a remote skill tree as (rel_path, bytes) using a base64-tar stream.
fn remote_read_tree(host: &str, base_expr: &str, name: &str) -> Result<Vec<(String, Vec<u8>)>, AppError> {
    let cmd = format!(
        "cd {base}/.claude/skills/'{name}' 2>/dev/null && tar cf - . | base64 -w0",
        base = base_expr, name = name.replace('\'', "'\\''"),
    );
    let stdout = ssh_run(host, &cmd)?;
    let tar_bytes = STANDARD.decode(String::from_utf8_lossy(&stdout).trim().as_bytes())
        .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
    let mut archive = tar::Archive::new(std::io::Cursor::new(tar_bytes));
    let mut out = Vec::new();
    for entry in archive.entries().map_err(AppError::io)? {
        let mut entry = entry.map_err(AppError::io)?;
        if entry.header().entry_type().is_dir() { continue; }
        let rel = entry.path().map_err(AppError::io)?.to_string_lossy().trim_start_matches("./").replace('\\', "/");
        let mut buf = Vec::new();
        std::io::Read::read_to_end(&mut entry, &mut buf).map_err(AppError::io)?;
        out.push((rel, buf));
    }
    Ok(out)
}

#[tauri::command]
pub async fn read_remote_skill_tree(host: String, folder: String, scope: String, name: String) -> Result<Vec<SkillFilePayload>, AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe = folder.replace('\'', "'\\''");
        let base_expr = if scope == "user" { "$HOME".to_string() } else { format!("'{}'", safe) };
        let files = remote_read_tree(&host, &base_expr, &name)?;
        Ok(files.into_iter().map(|(rel_path, bytes)| SkillFilePayload {
            rel_path, content: STANDARD.encode(bytes), mode: None,
        }).collect())
    })
    .await
    .map_err(AppError::io)?
}

#[tauri::command]
pub async fn write_remote_skill_tree(host: String, folder: String, scope: String, name: String, files: Vec<SkillFilePayload>) -> Result<(), AppError> {
    tauri::async_runtime::spawn_blocking(move || {
        let safe = folder.replace('\'', "'\\''");
        let base_expr = if scope == "user" { "$HOME".to_string() } else { format!("'{}'", safe) };
        let safe_name = name.replace('\'', "'\\''");
        // Build a tar of the incoming files locally, stream it over ssh, extract remotely.
        let mut builder = tar::Builder::new(Vec::new());
        for f in &files {
            let bytes = STANDARD.decode(&f.content)
                .map_err(|e| AppError::io(std::io::Error::new(std::io::ErrorKind::InvalidData, e)))?;
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(f.mode.unwrap_or(0o644));
            header.set_cksum();
            builder.append_data(&mut header, &f.rel_path, std::io::Cursor::new(bytes)).map_err(AppError::io)?;
        }
        let tar_bytes = builder.into_inner().map_err(AppError::io)?;
        let b64 = STANDARD.encode(&tar_bytes);
        let dir = format!("{base}/.claude/skills/'{name}'", base = base_expr, name = safe_name);
        let remote_cmd = format!(
            "rm -rf {dir} && mkdir -p {dir} && base64 -d | tar xf - -C {dir}",
            dir = dir,
        );
        let mut child = ssh_command()
            .args(["-o", "ConnectTimeout=5", "-o", "BatchMode=no",
                   "-o", "StrictHostKeyChecking=accept-new", &host, &remote_cmd])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn().map_err(AppError::io)?;
        use std::io::Write;
        child.stdin.take().unwrap().write_all(b64.as_bytes()).map_err(AppError::io)?;
        let output = child.wait_with_output().map_err(AppError::io)?;
        if !output.status.success() {
            return Err(AppError::ssh(String::from_utf8_lossy(&output.stderr).trim().to_string()));
        }
        Ok(())
    })
    .await
    .map_err(AppError::io)?
}
```

Add `tar = "0.4"` to `Cargo.toml` `[dependencies]`.

- [ ] **Step 2: Register the commands**

`apps/desktop/src-tauri/src/lib.rs` — add inside `generate_handler![...]`:
```rust
            commands::skills::read_remote_skills,
            commands::skills::read_remote_skill_tree,
            commands::skills::write_remote_skill_tree,
```

- [ ] **Step 3: Build**

Run: `cargo check -p atelier` (from `apps/desktop/src-tauri/`).
Expected: clean. (These commands are integration-tested manually against a real host; no unit test — they're thin SSH wrappers, per the project's testing guidance.)

- [ ] **Step 4: Commit**

```bash
git add apps/desktop/src-tauri/src/commands/skills.rs apps/desktop/src-tauri/src/lib.rs apps/desktop/src-tauri/Cargo.toml
git commit -m "feat(desktop): add remote skill enumerate/read/write commands over ssh"
```

---

## Task 9: Desktop backend client methods

**Files:**
- Modify: `apps/desktop/src/lib/backendClient.ts`
- Modify: `apps/desktop/src/lib/backendClient.test.ts`

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/lib/backendClient.test.ts` (follow the existing fetch-mock style in that file):
```ts
it("getSkills GETs /skills", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
  const client = makeBackendClient(BASE);
  await client.getSkills();
  expect(fetchMock).toHaveBeenCalledWith(`${BASE}/skills`, expect.objectContaining({ method: "GET" }));
});

it("getSkill GETs /skills/:name", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ name: "x", files: [] }), { status: 200 }));
  const client = makeBackendClient(BASE);
  await client.getSkill("pdf-tools");
  expect(fetchMock).toHaveBeenCalledWith(`${BASE}/skills/pdf-tools`, expect.objectContaining({ method: "GET" }));
});

it("createSkill POSTs /skills", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ name: "x" }), { status: 201 }));
  const client = makeBackendClient(BASE);
  await client.createSkill({ name: "x", description: "d", files: [] });
  expect(fetchMock).toHaveBeenCalledWith(`${BASE}/skills`, expect.objectContaining({ method: "POST" }));
});
```

(Use whatever `fetchMock` handle the existing test file already sets up; match its imports.)

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test backendClient`
Expected: FAIL — `getSkills` is not a function.

- [ ] **Step 3: Add the methods + types**

In `apps/desktop/src/lib/backendClient.ts`, import the shared types and add methods to the object returned by `makeBackendClient`:
```ts
import type { Skill, SkillTree, CreateSkill } from "@atelier/shared";
```
Add inside the returned object (after `setPreference`):
```ts
    getSkills: () => req<Skill[]>("GET", "/skills"),
    getSkill: (name: string) => req<SkillTree>("GET", `/skills/${name}`),
    createSkill: (body: CreateSkill) => req<Skill>("POST", "/skills", body),
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test backendClient`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/backendClient.ts apps/desktop/src/lib/backendClient.test.ts
git commit -m "feat(desktop): add skill methods to backend client"
```

---

## Task 10: Merge + badge derivation (pure function)

**Files:**
- Create: `apps/desktop/src/lib/mergeSkills.ts`
- Create: `apps/desktop/src/lib/mergeSkills.test.ts`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/lib/mergeSkills.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { mergeSkills } from "./mergeSkills.js";

const server = [{ name: "a", description: "A", contentHash: "h1" }];
const local = [
  { name: "a", scope: "user" as const, description: "A", hash: "h1" }, // identical
];

describe("mergeSkills", () => {
  it("marks a server-only skill as available", () => {
    const rows = mergeSkills([{ name: "x", description: "X", contentHash: "hX" }], []);
    expect(rows).toEqual([
      expect.objectContaining({ name: "x", badge: "available", server: { present: true, hash: "hX" } }),
    ]);
  });

  it("marks a matching server+local skill as installed", () => {
    const rows = mergeSkills(server, local);
    expect(rows[0].badge).toBe("installed");
    expect(rows[0].user).toEqual({ present: true, hash: "h1" });
  });

  it("marks a differing server+local skill as update", () => {
    const rows = mergeSkills(server, [{ ...local[0], hash: "h2" }]);
    expect(rows[0].badge).toBe("update");
  });

  it("marks a local-only skill as local", () => {
    const rows = mergeSkills([], local);
    expect(rows[0].badge).toBe("local");
    expect(rows[0].server).toBeUndefined();
  });

  it("project presence takes badge precedence over user for the summary", () => {
    const rows = mergeSkills(server, [
      { name: "a", scope: "project", description: "A", hash: "h2" },
      { name: "a", scope: "user", description: "A", hash: "h1" },
    ]);
    expect(rows[0].badge).toBe("update"); // project differs from server
    expect(rows[0].user).toEqual({ present: true, hash: "h1" });
    expect(rows[0].project).toEqual({ present: true, hash: "h2" });
  });

  it("sorts rows by name", () => {
    const rows = mergeSkills(
      [{ name: "b", description: "", contentHash: "h" }, { name: "a", description: "", contentHash: "h" }],
      [],
    );
    expect(rows.map((r) => r.name)).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test mergeSkills`
Expected: FAIL — cannot find `./mergeSkills.js`.

- [ ] **Step 3: Implement**

`apps/desktop/src/lib/mergeSkills.ts`:
```ts
import type { Skill } from "@atelier/shared";

export type LocalSkill = {
  name: string;
  scope: "user" | "project";
  description: string;
  hash: string;
};

export type LocationStatus = { present: boolean; hash: string | null };
export type SkillBadge = "available" | "installed" | "update" | "local";

export type MergedSkill = {
  name: string;
  description: string;
  server?: LocationStatus;
  user?: LocationStatus;
  project?: LocationStatus;
  badge: SkillBadge;
};

function badgeFor(serverHash: string | undefined, localHash: string | undefined): SkillBadge {
  if (serverHash === undefined) return "local";
  if (localHash === undefined) return "available";
  return localHash === serverHash ? "installed" : "update";
}

export function mergeSkills(server: Skill[], local: LocalSkill[]): MergedSkill[] {
  const names = new Set<string>([...server.map((s) => s.name), ...local.map((l) => l.name)]);
  const serverByName = new Map(server.map((s) => [s.name, s]));
  const rows: MergedSkill[] = [];

  for (const name of names) {
    const srv = serverByName.get(name);
    const user = local.find((l) => l.name === name && l.scope === "user");
    const project = local.find((l) => l.name === name && l.scope === "project");
    const description = srv?.description ?? project?.description ?? user?.description ?? "";
    // Project takes precedence over user for the single summary badge.
    const localHash = project?.hash ?? user?.hash;
    rows.push({
      name,
      description,
      server: srv ? { present: true, hash: srv.contentHash } : undefined,
      user: user ? { present: true, hash: user.hash } : undefined,
      project: project ? { present: true, hash: project.hash } : undefined,
      badge: badgeFor(srv?.contentHash, localHash),
    });
  }

  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test mergeSkills`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/mergeSkills.ts apps/desktop/src/lib/mergeSkills.test.ts
git commit -m "feat(desktop): add skill merge + badge derivation"
```

---

## Task 11: Skills Zustand store

The store fetches the server list (via the backend client) and the local list (via Tauri commands), merges them, and exposes `install` / `update` / `upload` actions. Machine (local vs remote) is chosen from `remoteHost`.

**Files:**
- Create: `apps/desktop/src/store/skills.ts`
- Create: `apps/desktop/src/store/skills.test.ts`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/store/skills.test.ts`:
```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const client = vi.hoisted(() => ({
  getSkills: vi.fn(),
  getSkill: vi.fn(),
  createSkill: vi.fn(),
}));
vi.mock("@/store/backend", () => ({
  useBackend: { getState: () => ({ client: () => client }) },
}));

import { useSkills } from "./skills";

describe("useSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSkills.setState({ rows: [], status: "idle", error: null });
  });

  it("refresh merges server + local lists", async () => {
    client.getSkills.mockResolvedValue([{ name: "a", description: "A", contentHash: "h1" }]);
    invoke.mockResolvedValue([{ name: "a", scope: "user", description: "A", hash: "h1" }]);

    await useSkills.getState().refresh("ws-1", "/proj", null);

    const rows = useSkills.getState().rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].badge).toBe("installed");
    expect(invoke).toHaveBeenCalledWith("read_local_skills", { folder: "/proj" });
  });

  it("refresh uses the remote command when remoteHost is set", async () => {
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]);
    await useSkills.getState().refresh("ws-1", "/proj", "ssh.example.com");
    expect(invoke).toHaveBeenCalledWith("read_remote_skills", { host: "ssh.example.com", folder: "/proj" });
  });

  it("install pulls the tree from the server and writes it locally, then refreshes", async () => {
    client.getSkill.mockResolvedValue({ name: "a", files: [{ relPath: "SKILL.md", content: "aGk=" }] });
    client.getSkills.mockResolvedValue([{ name: "a", description: "A", contentHash: "h1" }]);
    invoke.mockResolvedValue([]); // write + refresh enumerate

    await useSkills.getState().install("a", "user", "/proj", null);

    expect(client.getSkill).toHaveBeenCalledWith("a");
    expect(invoke).toHaveBeenCalledWith("write_local_skill_tree", {
      folder: "/proj", scope: "user", name: "a",
      files: [{ relPath: "SKILL.md", content: "aGk=" }],
    });
  });

  it("upload reads the local tree and POSTs it to the server", async () => {
    invoke.mockResolvedValueOnce([{ relPath: "SKILL.md", content: "aGk=" }]); // read_local_skill_tree
    client.createSkill.mockResolvedValue({ name: "a" });
    client.getSkills.mockResolvedValue([]);
    invoke.mockResolvedValue([]); // refresh enumerate

    await useSkills.getState().upload("a", "user", "/proj", "Desc", null);

    expect(invoke).toHaveBeenCalledWith("read_local_skill_tree", { folder: "/proj", scope: "user", name: "a" });
    expect(client.createSkill).toHaveBeenCalledWith({
      name: "a", description: "Desc", files: [{ relPath: "SKILL.md", content: "aGk=" }],
    });
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test store/skills`
Expected: FAIL — cannot find `./skills`.

- [ ] **Step 3: Implement the store**

`apps/desktop/src/store/skills.ts`:
```ts
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useBackend } from "@/store/backend";
import { mergeSkills, type MergedSkill, type LocalSkill } from "@/lib/mergeSkills";
import type { SkillFile } from "@atelier/shared";

type Scope = "user" | "project";

type State = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  error: string | null;
  refresh: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  install: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  update: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  upload: (name: string, scope: Scope, folder: string, description: string, remoteHost: string | null) => Promise<void>;
};

function readLocal(folder: string, remoteHost: string | null): Promise<LocalSkill[]> {
  return remoteHost
    ? invoke<LocalSkill[]>("read_remote_skills", { host: remoteHost, folder })
    : invoke<LocalSkill[]>("read_local_skills", { folder });
}

function writeTree(name: string, scope: Scope, folder: string, files: SkillFile[], remoteHost: string | null): Promise<void> {
  return remoteHost
    ? invoke("write_remote_skill_tree", { host: remoteHost, folder, scope, name, files })
    : invoke("write_local_skill_tree", { folder, scope, name, files });
}

function readTree(name: string, scope: Scope, folder: string, remoteHost: string | null): Promise<SkillFile[]> {
  return remoteHost
    ? invoke<SkillFile[]>("read_remote_skill_tree", { host: remoteHost, folder, scope, name })
    : invoke<SkillFile[]>("read_local_skill_tree", { folder, scope, name });
}

export const useSkills = create<State>((set, get) => ({
  rows: [],
  status: "idle",
  error: null,

  refresh: async (_workspaceId, folder, remoteHost) => {
    set({ status: "loading", error: null });
    try {
      const client = useBackend.getState().client();
      const [server, local] = await Promise.all([
        client.getSkills(),
        readLocal(folder, remoteHost),
      ]);
      set({ rows: mergeSkills(server, local), status: "done" });
    } catch (e) {
      set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    }
  },

  install: async (name, scope, folder, remoteHost) => {
    const client = useBackend.getState().client();
    const tree = await client.getSkill(name);
    await writeTree(name, scope, folder, tree.files, remoteHost);
    await get().refresh("", folder, remoteHost);
  },

  update: async (name, scope, folder, remoteHost) => {
    await get().install(name, scope, folder, remoteHost); // install overwrites — same path
  },

  upload: async (name, scope, folder, description, remoteHost) => {
    const client = useBackend.getState().client();
    const files = await readTree(name, scope, folder, remoteHost);
    await client.createSkill({ name, description, files });
    await get().refresh("", folder, remoteHost);
  },
}));
```

Note: confirm `useBackend.getState().client()` is how the backend store exposes a `makeBackendClient` instance — check `apps/desktop/src/store/backend.ts`. If it exposes a raw `url` instead, build the client with `makeBackendClient(useBackend.getState().url)`.

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test store/skills`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/skills.ts apps/desktop/src/store/skills.test.ts
git commit -m "feat(desktop): add skills store"
```

---

## Task 12: SkillBadge atom

**Files:**
- Create: `apps/desktop/src/components/atoms/SkillBadge.tsx`
- Create: `apps/desktop/src/components/atoms/SkillBadge.test.tsx`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/components/atoms/SkillBadge.test.tsx`:
```tsx
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillBadge } from "./SkillBadge";

describe("SkillBadge", () => {
  it.each([
    ["available", "Available"],
    ["installed", "Installed"],
    ["update", "Update"],
    ["local", "Local"],
  ] as const)("renders the %s label", (badge, label) => {
    render(<SkillBadge badge={badge} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test SkillBadge`
Expected: FAIL — cannot find `./SkillBadge`.

- [ ] **Step 3: Implement**

`apps/desktop/src/components/atoms/SkillBadge.tsx`:
```tsx
import { cn } from "@/lib/utils";
import type { SkillBadge as Badge } from "@/lib/mergeSkills";

const LABELS: Record<Badge, string> = {
  available: "Available",
  installed: "Installed",
  update: "Update",
  local: "Local",
};

const STYLES: Record<Badge, string> = {
  available: "text-muted-foreground/60 border-border",
  installed: "text-emerald-400/80 border-emerald-500/30",
  update: "text-amber-400/80 border-amber-500/30",
  local: "text-sky-400/80 border-sky-500/30",
};

export function SkillBadge({ badge }: { badge: Badge }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded border px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.12em]",
        STYLES[badge],
      )}
    >
      {LABELS[badge]}
    </span>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test SkillBadge`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/atoms/SkillBadge.tsx apps/desktop/src/components/atoms/SkillBadge.test.tsx
git commit -m "feat(desktop): add SkillBadge atom"
```

---

## Task 13: SkillRow molecule

**Files:**
- Create: `apps/desktop/src/components/molecules/SkillRow.tsx`
- Create: `apps/desktop/src/components/molecules/SkillRow.test.tsx`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/components/molecules/SkillRow.test.tsx`:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillRow } from "./SkillRow";

const row = { name: "pdf-tools", description: "Extract & fill PDF forms", badge: "update" as const };

describe("SkillRow", () => {
  it("renders name, description, and badge", () => {
    render(<SkillRow skill={row} onSelect={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("Extract & fill PDF forms")).toBeInTheDocument();
    expect(screen.getByText("Update")).toBeInTheDocument();
  });

  it("calls onSelect with the name when clicked", () => {
    const onSelect = vi.fn();
    render(<SkillRow skill={row} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test SkillRow`
Expected: FAIL.

- [ ] **Step 3: Implement**

`apps/desktop/src/components/molecules/SkillRow.tsx`:
```tsx
import { SkillBadge } from "@/components/atoms/SkillBadge";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  skill: Pick<MergedSkill, "name" | "description" | "badge">;
  onSelect: (name: string) => void;
};

export function SkillRow({ skill, onSelect }: Props) {
  return (
    <button
      type="button"
      onClick={() => onSelect(skill.name)}
      className="flex w-full flex-col items-start gap-0.5 rounded px-2 py-1.5 text-left transition-colors hover:bg-muted/40"
    >
      <div className="flex w-full items-center gap-2">
        <span className="truncate font-mono text-[11px] text-foreground">{skill.name}</span>
        <span className="ml-auto">
          <SkillBadge badge={skill.badge} />
        </span>
      </div>
      {skill.description && (
        <span className="line-clamp-1 font-mono text-[9px] text-muted-foreground/50">
          {skill.description}
        </span>
      )}
    </button>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test SkillRow`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/molecules/SkillRow.tsx apps/desktop/src/components/molecules/SkillRow.test.tsx
git commit -m "feat(desktop): add SkillRow molecule"
```

---

## Task 14: SkillList organism

**Files:**
- Create: `apps/desktop/src/components/organisms/SkillList.tsx`
- Create: `apps/desktop/src/components/organisms/SkillList.test.tsx`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/components/organisms/SkillList.test.tsx`:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillList } from "./SkillList";

const rows = [
  { name: "pdf-tools", description: "PDF", badge: "update" as const },
  { name: "brainstorming", description: "Ideas", badge: "installed" as const },
];

describe("SkillList", () => {
  it("renders all rows", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} />);
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.getByText("brainstorming")).toBeInTheDocument();
  });

  it("filters by the typed query", () => {
    render(<SkillList rows={rows} status="done" onSelect={() => {}} />);
    fireEvent.change(screen.getByLabelText("Filter skills"), { target: { value: "pdf" } });
    expect(screen.getByText("pdf-tools")).toBeInTheDocument();
    expect(screen.queryByText("brainstorming")).not.toBeInTheDocument();
  });

  it("shows an empty message when there are no skills", () => {
    render(<SkillList rows={[]} status="done" onSelect={() => {}} />);
    expect(screen.getByText("No skills found.")).toBeInTheDocument();
  });

  it("forwards selection", () => {
    const onSelect = vi.fn();
    render(<SkillList rows={rows} status="done" onSelect={onSelect} />);
    fireEvent.click(screen.getByText("pdf-tools"));
    expect(onSelect).toHaveBeenCalledWith("pdf-tools");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test SkillList`
Expected: FAIL.

- [ ] **Step 3: Implement**

`apps/desktop/src/components/organisms/SkillList.tsx`:
```tsx
import { useState } from "react";
import { Search } from "lucide-react";
import { SkillRow } from "@/components/molecules/SkillRow";
import type { MergedSkill } from "@/lib/mergeSkills";

type Props = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  onSelect: (name: string) => void;
};

export function SkillList({ rows, status, onSelect }: Props) {
  const [filter, setFilter] = useState("");
  const q = filter.toLowerCase();
  const filtered = rows.filter((r) => r.name.toLowerCase().includes(q));

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="shrink-0 px-3 pb-1 pt-2">
        <div className="flex items-center gap-1.5 rounded border border-border bg-muted/20 px-2 py-1">
          <Search className="size-2.5 shrink-0 text-muted-foreground/40" />
          <input
            id="skills-filter"
            aria-label="Filter skills"
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter…"
            className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-foreground outline-none placeholder:text-muted-foreground/30"
          />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pt-1">
        {status === "loading" ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">Loading…</p>
        ) : filtered.length === 0 ? (
          <p className="px-2 py-3 font-mono text-[10px] text-muted-foreground/30">
            {filter ? "No matches." : "No skills found."}
          </p>
        ) : (
          filtered.map((r) => <SkillRow key={r.name} skill={r} onSelect={onSelect} />)
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test SkillList`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SkillList.tsx apps/desktop/src/components/organisms/SkillList.test.tsx
git commit -m "feat(desktop): add SkillList organism"
```

---

## Task 15: SkillDetail organism

**Files:**
- Create: `apps/desktop/src/components/organisms/SkillDetail.tsx`
- Create: `apps/desktop/src/components/organisms/SkillDetail.test.tsx`

- [ ] **Step 1: Write the failing test**

`apps/desktop/src/components/organisms/SkillDetail.test.tsx`:
```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SkillDetail } from "./SkillDetail";

const base = {
  name: "pdf-tools",
  description: "PDF",
  server: { present: true, hash: "h1" },
  user: undefined,
  project: { present: true, hash: "h2" },
  badge: "update" as const,
};

const handlers = { onBack: vi.fn(), onInstall: vi.fn(), onUpdate: vi.fn(), onUpload: vi.fn() };

describe("SkillDetail", () => {
  it("shows Install to user when user-level is absent", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    const btn = screen.getByRole("button", { name: "Install to user" });
    fireEvent.click(btn);
    expect(handlers.onInstall).toHaveBeenCalledWith("user");
  });

  it("shows Update for a differing project location", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: "Update project" }));
    expect(handlers.onUpdate).toHaveBeenCalledWith("project");
  });

  it("disables Upload when already on the server", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    expect(screen.getByRole("button", { name: /upload to server/i })).toBeDisabled();
  });

  it("enables Upload for a local-only skill", () => {
    const localOnly = { name: "x", description: "", server: undefined, user: { present: true, hash: "h" }, project: undefined, badge: "local" as const };
    render(<SkillDetail skill={localOnly} {...handlers} />);
    const btn = screen.getByRole("button", { name: /upload to server/i });
    expect(btn).toBeEnabled();
    fireEvent.click(btn);
    expect(handlers.onUpload).toHaveBeenCalledWith("user");
  });

  it("calls onBack", () => {
    render(<SkillDetail skill={base} {...handlers} />);
    fireEvent.click(screen.getByRole("button", { name: /back/i }));
    expect(handlers.onBack).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `pnpm --filter @atelier/desktop test SkillDetail`
Expected: FAIL.

- [ ] **Step 3: Implement**

`apps/desktop/src/components/organisms/SkillDetail.tsx`:
```tsx
import { ChevronLeft } from "lucide-react";
import type { MergedSkill } from "@/lib/mergeSkills";

type Scope = "user" | "project";

type Props = {
  skill: MergedSkill;
  onBack: () => void;
  onInstall: (scope: Scope) => void;
  onUpdate: (scope: Scope) => void;
  onUpload: (scope: Scope) => void;
};

function statusLabel(loc: { present: boolean; hash: string | null } | undefined, serverHash: string | null | undefined) {
  if (!loc?.present) return "✗ not installed";
  if (serverHash != null && loc.hash !== serverHash) return "⚠ differs";
  return "✓ installed";
}

export function SkillDetail({ skill, onBack, onInstall, onUpdate, onUpload }: Props) {
  const serverHash = skill.server?.hash ?? null;
  const localScope: Scope | null = skill.project?.present ? "project" : skill.user?.present ? "user" : null;

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <button
        type="button"
        onClick={onBack}
        className="flex items-center gap-1 px-3 py-2 font-mono text-[10px] text-muted-foreground/60 hover:text-foreground"
      >
        <ChevronLeft className="size-3" /> back
      </button>

      <div className="px-4">
        <h3 className="font-mono text-[13px] text-foreground">{skill.name}</h3>
        {skill.description && (
          <p className="mt-0.5 font-mono text-[10px] text-muted-foreground/60">{skill.description}</p>
        )}
      </div>

      <div className="mt-3 space-y-1 border-y border-border px-4 py-2 font-mono text-[10px]">
        <div className="flex justify-between">
          <span className="text-muted-foreground/50">Server</span>
          <span>{skill.server?.present ? "✓ available" : "✗ absent"}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground/50">User ~/</span>
          <span>{statusLabel(skill.user, serverHash)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground/50">Project ./</span>
          <span>{statusLabel(skill.project, serverHash)}</span>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 p-4">
        {skill.server?.present && (["user", "project"] as Scope[]).map((scope) => {
          const loc = scope === "user" ? skill.user : skill.project;
          if (!loc?.present) {
            return (
              <button key={scope} type="button" onClick={() => onInstall(scope)}
                className="rounded border border-border px-2 py-1.5 font-mono text-[10px] hover:bg-muted/40">
                Install to {scope}
              </button>
            );
          }
          if (serverHash != null && loc.hash !== serverHash) {
            return (
              <button key={scope} type="button" onClick={() => onUpdate(scope)}
                className="rounded border border-amber-500/30 px-2 py-1.5 font-mono text-[10px] text-amber-400/80 hover:bg-muted/40">
                Update {scope}
              </button>
            );
          }
          return null;
        })}

        <button
          type="button"
          disabled={skill.server?.present || !localScope}
          onClick={() => localScope && onUpload(localScope)}
          className="rounded border border-border px-2 py-1.5 font-mono text-[10px] hover:bg-muted/40 disabled:opacity-30"
        >
          Upload to server
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run to verify pass**

Run: `pnpm --filter @atelier/desktop test SkillDetail`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/SkillDetail.tsx apps/desktop/src/components/organisms/SkillDetail.test.tsx
git commit -m "feat(desktop): add SkillDetail organism"
```

---

## Task 16: Wire the `skills` tab into WorkspacePanel

**Files:**
- Modify: `apps/desktop/src/components/WorkspacePanel.tsx`

- [ ] **Step 1: Add the tab + state + content**

In `apps/desktop/src/components/WorkspacePanel.tsx`:

1. Update the tab type and list:
```ts
type Tab = "tools" | "files" | "skills";
const TABS: Tab[] = ["tools", "files", "skills"];
```

2. Add imports:
```ts
import { SkillList } from "@/components/organisms/SkillList";
import { SkillDetail } from "@/components/organisms/SkillDetail";
import { useSkills } from "@/store/skills";
```

3. Add state + store wiring inside the component (near the other `useState`s):
```ts
const [selectedSkill, setSelectedSkill] = useState<string | null>(null);
const skillRows = useSkills((s) => s.rows);
const skillStatus = useSkills((s) => s.status);
const refreshSkills = useSkills((s) => s.refresh);
const installSkill = useSkills((s) => s.install);
const updateSkill = useSkills((s) => s.update);
const uploadSkill = useSkills((s) => s.upload);
```

4. Fetch skills when the tab is first opened (add an effect):
```ts
useEffect(() => {
  if (activeTab === "skills" && skillStatus === "idle") {
    refreshSkills(workspaceId, folder, remoteHost ?? null);
  }
}, [activeTab, skillStatus, refreshSkills, workspaceId, folder, remoteHost]);
```

5. Reset `selectedSkill` in the existing workspace-change effect (the one that resets `setFilter("")` etc.): add `setSelectedSkill(null);`.

6. Add the skills tab content panel after the files panel `</div>` (keep mounted, mirroring files):
```tsx
{/* Skills tab */}
<div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", activeTab !== "skills" && "hidden")}>
  {selectedSkill ? (
    (() => {
      const skill = skillRows.find((r) => r.name === selectedSkill);
      if (!skill) return null;
      return (
        <SkillDetail
          skill={skill}
          onBack={() => setSelectedSkill(null)}
          onInstall={(scope) => installSkill(skill.name, scope, folder, remoteHost ?? null)}
          onUpdate={(scope) => updateSkill(skill.name, scope, folder, remoteHost ?? null)}
          onUpload={(scope) => uploadSkill(skill.name, scope, folder, skill.description, remoteHost ?? null)}
        />
      );
    })()
  ) : (
    <SkillList rows={skillRows} status={skillStatus} onSelect={setSelectedSkill} />
  )}
</div>
```

Note: the existing tab-bar `.map` already renders every entry in `TABS`, so the `skills` button appears automatically. The JetBrains-only `onClick` branch keyed on `"files"` is untouched.

- [ ] **Step 2: Typecheck + run the existing WorkspacePanel tests**

Run: `pnpm --filter @atelier/desktop typecheck && pnpm --filter @atelier/desktop test WorkspacePanel`
Expected: clean typecheck; existing WorkspacePanel tests still pass (add an `useSkills` mock to that test file if it renders the panel without one — mirror the existing store mocks there).

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/components/WorkspacePanel.tsx
git commit -m "feat(desktop): add skills tab to the workspace drawer"
```

---

## Task 17: Documentation

**Files:**
- Modify: `docs/architecture.md`
- Modify: `docs/project-plan.md` (or the relevant `docs/phases/<semver>.md`)

- [ ] **Step 1: Document the feature**

Add to `docs/architecture.md` a short "Skills" subsection covering: the backend `skills`/`skill_files` tables, the `/skills` routes, the Rust enumerate/read/write commands (local + remote), the canonical content-hash and its TS↔Rust parity requirement, and the drawer merge/badge model. Reference this plan and the spec.

Add a line to the relevant phase doc noting server-side skills landed (this is 2.0.0+ since it depends on the deployed backend).

- [ ] **Step 2: Commit**

```bash
git add docs/architecture.md docs/project-plan.md
git commit -m "docs: document server-side skills"
```

---

## Final verification

- [ ] **Step 1: Full typecheck + tests across the monorepo**

Run: `pnpm -r typecheck && pnpm -r test`
Expected: all pass. (Per project memory: typecheck + test before every push, no exceptions.)

- [ ] **Step 2: Rust build + tests**

Run (from `apps/desktop/src-tauri/`): `cargo test -p atelier --lib commands::skills && cargo check -p atelier`
Expected: pass + clean.

- [ ] **Step 3: Push and open a GitLab MR**

```bash
git push -u origin feat/server-side-skills-drawer
```
Then open a GitLab MR (per project convention — VCS host is GitLab; open the MR immediately after pushing).

---

## Self-review notes

- **Spec coverage:** data model → Task 4; shared types → Task 1; `/skills` routes incl. 409 → Task 5; Rust local commands → Task 7; Rust remote commands → Task 8; hash parity invariant → Tasks 2/3/6; merge + 4 badge states → Task 10; tab + list + detail + per-skill buttons → Tasks 12–16; testing requirements → each task's tests; docs → Task 17. No uncovered requirement.
- **Hash parity** is the highest-risk area; it is pinned by a single shared fixture asserted on both sides (Task 3 TS, Task 6 Rust) before any install logic depends on it.
- **Open confirmations flagged inline** (not placeholders): Drizzle relational-query availability in `db/client.ts` (Task 5), the backend store's client accessor shape (Task 11), the `include_str!` relative depth and crate name (Task 6), and the WorkspacePanel test's store mocks (Task 16). Each tells the engineer exactly what to check and the fallback.
