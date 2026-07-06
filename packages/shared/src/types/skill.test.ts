import { describe, it, expect } from "vitest";
import { SkillFileSchema, SkillSchema, SkillTreeSchema, CreateSkillSchema } from "./skill.js";

describe("SkillFileSchema", () => {
  const base = { relPath: "SKILL.md", content: "aGk=" };

  it("accepts a numeric mode", () => {
    expect(SkillFileSchema.parse({ ...base, mode: 0o644 }).mode).toBe(0o644);
  });

  it("accepts an omitted mode", () => {
    expect(SkillFileSchema.parse(base).mode).toBeUndefined();
  });

  it("accepts a null mode (desktop serializes Option::None as null)", () => {
    expect(SkillFileSchema.parse({ ...base, mode: null }).mode).toBeNull();
  });

  it("rejects an empty relPath", () => {
    expect(() => SkillFileSchema.parse({ ...base, relPath: "" })).toThrow();
  });

  it("accepts a nested relative path", () => {
    expect(SkillFileSchema.parse({ ...base, relPath: "scripts/run.sh" }).relPath).toBe(
      "scripts/run.sh",
    );
  });

  it("accepts a bare single-dot relPath (harmless no-op path component)", () => {
    expect(SkillFileSchema.parse({ ...base, relPath: "." }).relPath).toBe(".");
  });

  it("rejects a relPath with '..' segments", () => {
    expect(() => SkillFileSchema.parse({ ...base, relPath: "../../etc/passwd" })).toThrow();
  });

  it("rejects an absolute relPath (leading slash)", () => {
    expect(() => SkillFileSchema.parse({ ...base, relPath: "/etc/passwd" })).toThrow();
  });

  it("rejects a backslash absolute / drive relPath", () => {
    expect(() => SkillFileSchema.parse({ ...base, relPath: "\\windows\\x" })).toThrow();
    expect(() => SkillFileSchema.parse({ ...base, relPath: "C:\\windows\\x" })).toThrow();
    expect(() => SkillFileSchema.parse({ ...base, relPath: "a\\..\\b" })).toThrow();
  });

  it("rejects a non-integer mode", () => {
    expect(() => SkillFileSchema.parse({ ...base, mode: 1.5 })).toThrow();
  });

  it("rejects content over the base64 size cap", () => {
    expect(() =>
      SkillFileSchema.parse({ ...base, content: "a".repeat(14_000_001) }),
    ).toThrow();
  });
});

describe("SkillSchema", () => {
  const skill = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "pdf-tools",
    description: "Extract & fill PDF forms",
    contentHash: "abc123",
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  };

  it("accepts a valid skill", () => {
    expect(SkillSchema.parse(skill)).toEqual(skill);
  });
  it("rejects a non-uuid id", () => {
    expect(() => SkillSchema.parse({ ...skill, id: "nope" })).toThrow();
  });
  it("rejects an empty name", () => {
    expect(() => SkillSchema.parse({ ...skill, name: "" })).toThrow();
  });
  it("rejects a name over the max length", () => {
    expect(() => SkillSchema.parse({ ...skill, name: "a".repeat(201) })).toThrow();
  });
  it("rejects a description over the max length", () => {
    expect(() => SkillSchema.parse({ ...skill, description: "a".repeat(2001) })).toThrow();
  });
  it("rejects a contentHash over the max length", () => {
    expect(() => SkillSchema.parse({ ...skill, contentHash: "a".repeat(257) })).toThrow();
  });
});

describe("SkillTreeSchema", () => {
  const skill = {
    id: "00000000-0000-4000-8000-000000000001",
    name: "pdf-tools",
    description: "Extract & fill PDF forms",
    contentHash: "abc123",
    createdAt: "2024-01-01T00:00:00.000Z",
    updatedAt: "2024-01-01T00:00:00.000Z",
  };
  const file = { relPath: "SKILL.md", content: "aGVsbG8=", mode: 420 };

  it("accepts a skill with files", () => {
    expect(SkillTreeSchema.parse({ ...skill, files: [file] }).files).toHaveLength(1);
  });
});

describe("CreateSkillSchema", () => {
  const file = { relPath: "SKILL.md", content: "aGk=", mode: null };

  it("accepts files carrying a null mode", () => {
    const parsed = CreateSkillSchema.parse({ name: "pdf-tools", description: "d", files: [file] });
    expect(parsed.files[0].mode).toBeNull();
  });

  it("rejects an empty files array", () => {
    expect(() => CreateSkillSchema.parse({ name: "x", description: "d", files: [] })).toThrow();
  });

  it("rejects a files array over the max length", () => {
    const files = Array.from({ length: 1001 }, () => file);
    expect(() => CreateSkillSchema.parse({ name: "x", description: "d", files })).toThrow();
  });
});
