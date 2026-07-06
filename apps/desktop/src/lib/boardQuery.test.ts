import { describe, it, expect } from "vitest";
import { str, buildQuery, parseLabels } from "./boardQuery";

describe("str", () => {
  it("returns the value when it is a string", () => {
    expect(str("hello")).toBe("hello");
  });
  it("returns an empty string for non-string values", () => {
    expect(str(undefined)).toBe("");
    expect(str(42)).toBe("");
    expect(str(null)).toBe("");
  });
});

describe("buildQuery", () => {
  it("merges the patch into the existing value", () => {
    expect(buildQuery({ a: "1" }, { b: "2" })).toEqual({ a: "1", b: "2" });
  });
  it("prunes empty-string values", () => {
    expect(buildQuery({ a: "1" }, { a: "" })).toEqual({});
  });
  it("prunes undefined values", () => {
    expect(buildQuery({ a: "1" }, { a: undefined })).toEqual({});
  });
  it("prunes empty arrays", () => {
    expect(buildQuery({}, { labels: [] })).toEqual({});
  });
  it("keeps non-empty arrays", () => {
    expect(buildQuery({}, { labels: ["bug"] })).toEqual({ labels: ["bug"] });
  });
});

describe("parseLabels", () => {
  it("splits comma-separated values and trims whitespace", () => {
    expect(parseLabels("bug, p1,  urgent")).toEqual(["bug", "p1", "urgent"]);
  });
  it("filters out empty entries", () => {
    expect(parseLabels("bug,, p1,")).toEqual(["bug", "p1"]);
  });
  it("returns an empty array for empty input", () => {
    expect(parseLabels("")).toEqual([]);
  });
});
