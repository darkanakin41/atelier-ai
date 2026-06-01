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
