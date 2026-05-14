import { describe, it, expect } from "vitest";
import { PreferenceKeySchema, PreferenceSchema } from "./types/preferences";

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

  it("accepts null as value (z.unknown allows anything)", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, value: null })).not.toThrow();
  });

  it("accepts a numeric value", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, value: 200 })).not.toThrow();
  });

  it("rejects an invalid key", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, key: "bad.key" })).toThrow();
  });

  it("rejects an invalid updatedAt datetime", () => {
    expect(() => PreferenceSchema.parse({ ...BASE, updatedAt: "not-a-date" })).toThrow();
  });
});
