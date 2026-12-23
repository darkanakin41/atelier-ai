import { describe, expect, it } from "vitest";
import { HIDDEN_CHARACTER, stripHiddenCharacters } from "./hiddenCharacters";

describe("hidden characters", () => {
  it.each([
    ["zero-width space", "\u200b"],
    ["direction override", "\u202e"],
    ["combining grapheme joiner", "\u034f"],
    ["Hangul filler", "\u3164"],
    ["blank braille pattern", "\u2800"],
    ["variation selector", "\ufe0f"],
    ["supplementary variation selector", "\u{e0100}"],
    ["tag character", "\u{e0041}"],
    ["line separator", "\u2028"],
    ["paragraph separator", "\u2029"],
    ["private use character", "\ue000"],
    ["interlinear annotation mark", "\ufff9"],
  ])("finds and removes a %s", (_name, character) => {
    expect(HIDDEN_CHARACTER.test(`a${character}b`)).toBe(true);
    expect(stripHiddenCharacters(`a${character}b${character}`)).toBe("ab");
  });

  it("keeps visible text in any script", () => {
    const text = "déjà vu e\u0301 … Привет 日本語 שלום → ✓ `a` 1\u00a02";
    expect(HIDDEN_CHARACTER.test(text)).toBe(false);
    expect(stripHiddenCharacters(text)).toBe(text);
  });
});
