import { describe, it, expect } from "vitest";
import { basename } from "./basename";

describe("basename", () => {
  it("returns the last segment of a unix path", () => {
    expect(basename("/home/user/projects/atelier")).toBe("atelier");
  });

  it("returns the last segment of a windows backslash path", () => {
    expect(basename("C:\\Users\\darka\\projects\\atelier")).toBe("atelier");
  });

  it("ignores trailing slashes", () => {
    expect(basename("/home/user/atelier/")).toBe("atelier");
    expect(basename("/home/user/atelier///")).toBe("atelier");
    expect(basename("C:\\Users\\atelier\\\\")).toBe("atelier");
  });

  it("returns a single segment unchanged", () => {
    expect(basename("atelier")).toBe("atelier");
  });

  it("returns an empty string for an empty path", () => {
    expect(basename("")).toBe("");
  });
});
