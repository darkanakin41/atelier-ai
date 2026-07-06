import { describe, it, expect } from "vitest";
import { PreferenceKeySchema, PreferenceSchema } from "./preferences";

describe("PreferenceKeySchema", () => {
  it.each(["ui.theme", "ui.sidebar_width", "workspace.default_agent"])(
    "accepts valid key %s",
    (key) => {
      expect(() => PreferenceKeySchema.parse(key)).not.toThrow();
    },
  );

  it("rejects an unknown key", () => {
    expect(() => PreferenceKeySchema.parse("unknown.key")).toThrow();
  });

  it("rejects an empty string", () => {
    expect(() => PreferenceKeySchema.parse("")).toThrow();
  });
});

describe("PreferenceSchema", () => {
  const BASE = {
    key: "ui.theme" as const,
    value: "dark",
    updatedAt: "2024-01-01T00:00:00.000Z",
  };

  it("accepts a valid preference", () => {
    expect(() => PreferenceSchema.parse(BASE)).not.toThrow();
  });

  it("accepts a numeric sidebar width", () => {
    expect(() =>
      PreferenceSchema.parse({ ...BASE, key: "ui.sidebar_width", value: 200 }),
    ).not.toThrow();
  });

  it("accepts a default_agent string", () => {
    expect(() =>
      PreferenceSchema.parse({ ...BASE, key: "workspace.default_agent", value: "claude" }),
    ).not.toThrow();
  });

  it("rejects null as value", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, value: null })).toThrow();
  });

  it("rejects a boolean value", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, value: true })).toThrow();
  });

  it("rejects an out-of-contract theme value", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, value: "purple" })).toThrow();
  });

  it("rejects a non-numeric sidebar width", () => {
    expect(() =>
      PreferenceSchema.parse({ ...BASE, key: "ui.sidebar_width", value: "abc" }),
    ).toThrow();
  });

  it("rejects a sidebar width above the max bound", () => {
    expect(() =>
      PreferenceSchema.parse({ ...BASE, key: "ui.sidebar_width", value: 10001 }),
    ).toThrow();
  });

  it("rejects an empty default_agent", () => {
    expect(() =>
      PreferenceSchema.parse({ ...BASE, key: "workspace.default_agent", value: "" }),
    ).toThrow();
  });

  it("rejects an invalid key", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, key: "bad.key" })).toThrow();
  });

  it("rejects an invalid updatedAt datetime", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, updatedAt: "not-a-date" })).toThrow();
  });
});
