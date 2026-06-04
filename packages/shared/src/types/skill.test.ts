import { describe, it, expect } from "vitest";
import { SkillFileSchema, CreateSkillSchema } from "./skill.js";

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
});
