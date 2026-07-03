import { describe, it, expect } from "vitest";
import {
  SkillFileSchema,
  SkillSchema,
  SkillTreeSchema,
  CreateSkillSchema,
} from "./types/skill.js";

const file = { relPath: "SKILL.md", content: "aGVsbG8=", mode: 420 };
const skill = {
  id: "00000000-0000-4000-8000-000000000001",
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
