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
  it("returns an empty object when all three are undefined", () => {
    expect(resolveInheritedLaunchDefaults(undefined, undefined, undefined)).toEqual({});
  });

  it("falls back to the global default when project and workspace have none", () => {
    expect(resolveInheritedLaunchDefaults({ model: "opus", planMode: true }, undefined, undefined)).toEqual({
      model: "opus",
      planMode: true,
    });
  });

  it("falls back to the project's defaults field-by-field over the global default", () => {
    expect(
      resolveInheritedLaunchDefaults({ model: "opus", planMode: true }, { model: "sonnet" }, undefined),
    ).toEqual({ model: "sonnet", planMode: true });
  });

  it("lets the workspace override individual fields while inheriting the rest from project and global", () => {
    expect(
      resolveInheritedLaunchDefaults(
        { model: "opus", planMode: true, extraArgs: "-a" },
        { model: "sonnet" },
        { planMode: false },
      ),
    ).toEqual({ model: "sonnet", planMode: false, extraArgs: "-a" });
  });

  it("the workspace wins over the project which wins over the global default on the same field", () => {
    expect(
      resolveInheritedLaunchDefaults({ model: "global" }, { model: "project" }, { model: "workspace" }),
    ).toEqual({ model: "workspace" });
  });

  it("an explicit empty-string model override (\"no model\", #507) beats an inherited project/global model", () => {
    expect(
      resolveInheritedLaunchDefaults({ model: "global" }, { model: "project" }, { model: "" }),
    ).toEqual({ model: "" });
  });
});
