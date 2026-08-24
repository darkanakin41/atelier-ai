import { describe, it, expect } from "vitest";
import { buildPathSegments, canAscend, ascendPath, descendPath } from "./remoteBrowsePath";

describe("buildPathSegments", () => {
  it("builds a single root segment for home alone", () => {
    expect(buildPathSegments("~")).toEqual([{ label: "~", path: "~" }]);
  });

  it("builds a single root segment for filesystem root alone", () => {
    expect(buildPathSegments("/")).toEqual([{ label: "/", path: "/" }]);
  });

  it("splits a home-relative path into cumulative segments", () => {
    expect(buildPathSegments("~/projects/api")).toEqual([
      { label: "~", path: "~" },
      { label: "projects", path: "~/projects" },
      { label: "api", path: "~/projects/api" },
    ]);
  });

  it("splits an absolute path into cumulative segments", () => {
    expect(buildPathSegments("/home/user/api")).toEqual([
      { label: "/", path: "/" },
      { label: "home", path: "/home" },
      { label: "user", path: "/home/user" },
      { label: "api", path: "/home/user/api" },
    ]);
  });

  it("ignores a trailing slash", () => {
    expect(buildPathSegments("~/projects/")).toEqual([
      { label: "~", path: "~" },
      { label: "projects", path: "~/projects" },
    ]);
  });
});

describe("canAscend", () => {
  it("is false at home", () => {
    expect(canAscend("~")).toBe(false);
  });

  it("is false at filesystem root", () => {
    expect(canAscend("/")).toBe(false);
  });

  it("is true below home", () => {
    expect(canAscend("~/projects")).toBe(true);
  });

  it("is true below filesystem root", () => {
    expect(canAscend("/home")).toBe(true);
  });
});

describe("ascendPath", () => {
  it("returns the parent segment's path", () => {
    expect(ascendPath("~/projects/api")).toBe("~/projects");
  });

  it("stays at home when already at home", () => {
    expect(ascendPath("~")).toBe("~");
  });

  it("stays at root when already at root", () => {
    expect(ascendPath("/")).toBe("/");
  });

  it("ascends from a single level below root to root", () => {
    expect(ascendPath("/home")).toBe("/");
  });
});

describe("descendPath", () => {
  it("appends a directory under home", () => {
    expect(descendPath("~", "projects")).toBe("~/projects");
  });

  it("appends a directory under an absolute path", () => {
    expect(descendPath("/home/user", "api")).toBe("/home/user/api");
  });

  it("appends a directory directly under root without doubling the slash", () => {
    expect(descendPath("/", "home")).toBe("/home");
  });
});
