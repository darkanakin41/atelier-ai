import { describe, it, expect } from "vitest";
import { resolveInheritedEnv, resolveInheritedLaunchDefaults } from "./resolveInheritedConfig";

describe("resolveInheritedEnv", () => {
  it("returns undefined when neither project nor workspace has env", () => {
    expect(resolveInheritedEnv(undefined, undefined)).toBeUndefined();
  });

  it("falls back to project env when the workspace has none", () => {
    expect(resolveInheritedEnv({ FOO: "bar" }, undefined)).toEqual({ FOO: "bar" });
  });

  it("uses workspace env alone when the project has none", () => {
    expect(resolveInheritedEnv(undefined, { FOO: "baz" })).toEqual({ FOO: "baz" });
  });

  it("merges both, with the workspace winning on a key collision", () => {
    expect(resolveInheritedEnv({ FOO: "project", BAR: "project" }, { FOO: "workspace" })).toEqual({
      FOO: "workspace",
      BAR: "project",
    });
  });
});

describe("resolveInheritedLaunchDefaults", () => {
  it("returns an empty object when both are undefined", () => {
    expect(resolveInheritedLaunchDefaults(undefined, undefined)).toEqual({});
  });

  it("falls back to the project's defaults field-by-field", () => {
    expect(resolveInheritedLaunchDefaults({ model: "opus", planMode: true }, undefined)).toEqual({
      model: "opus",
      planMode: true,
    });
  });

  it("lets the workspace override individual fields while inheriting the rest", () => {
    expect(
      resolveInheritedLaunchDefaults({ model: "opus", planMode: true }, { model: "sonnet" }),
    ).toEqual({ model: "sonnet", planMode: true });
  });
});
