import { describe, it, expect } from "vitest";
import { rowsFromEnv, envFromRows } from "./envRows";

describe("rowsFromEnv", () => {
  it("returns an empty array for undefined", () => {
    expect(rowsFromEnv(undefined)).toEqual([]);
  });

  it("converts an env map to rows", () => {
    expect(rowsFromEnv({ FOO: "bar", BAZ: "qux" })).toEqual([
      { key: "FOO", value: "bar" },
      { key: "BAZ", value: "qux" },
    ]);
  });
});

describe("envFromRows", () => {
  it("returns an empty object for no rows", () => {
    expect(envFromRows([])).toEqual({});
  });

  it("converts rows to an env map, trimming keys", () => {
    expect(envFromRows([{ key: " FOO ", value: "bar" }])).toEqual({ FOO: "bar" });
  });

  it("drops rows with an empty/whitespace-only key", () => {
    expect(envFromRows([{ key: "", value: "x" }, { key: "  ", value: "y" }, { key: "OK", value: "z" }])).toEqual({
      OK: "z",
    });
  });
});
