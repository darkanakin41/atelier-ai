import { describe, it, expect } from "vitest";
import { omitKey } from "./omitKey";

describe("omitKey", () => {
  it("removes the given key", () => {
    expect(omitKey({ a: 1, b: 2 }, "a")).toEqual({ b: 2 });
  });

  it("returns an equivalent object when the key is absent", () => {
    expect(omitKey({ a: 1, b: 2 }, "c")).toEqual({ a: 1, b: 2 });
  });

  it("does not mutate the input", () => {
    const input = { a: 1, b: 2 };
    omitKey(input, "a");
    expect(input).toEqual({ a: 1, b: 2 });
  });

  it("handles an empty record", () => {
    expect(omitKey({}, "a")).toEqual({});
  });
});
